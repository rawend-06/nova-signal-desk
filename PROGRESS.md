# Nova Signal Desk — PROGRESS

> Lees dit bestand eerst bij elke nieuwe sessie. Volledige opdracht: `NOVA_PROMPT_NIEUW.md`.

## Status
- **Alle fasen (0 t/m 14 en fase B, back-ups) zijn gebouwd** (fase 12 en 13: 2026-12-13; hartslag-bewaking 2026-11-30). De sectie "Beveiliging" is afgewerkt (2026-11-30); de twee open punten zijn gedicht (2026-12-13). Volgende: op de server installeren en de niet-geverifieerde punten hieronder controleren. Committen pas als de gebruiker het zegt.
- **Deploy (2026-11-30):** de app is van de server gehaald en komt er pas weer op als alles klaar is. Controles op de server (Docker, Litestream, Ollama, Telegram) wachten dus tot dan; bij die nieuwe installatie de README volgen (incl. rechten op de snapshotmap).
- Tests: `npm test` → 338/338 groen (fase 12 en 13, fase 11, nepgeld, verlieslimiet, push, o.a. beveiliging/2FA, Mijn crypto, Waarom-uitleg, zelflerend systeem, back-ups, retentie, herstel, Sentinel, signaal-engine, niveaus, cijfercontrole, rapport, `/api/signals`, uitkomsten, trefkans vs. toeval, checker, backtest, overzicht, muntdetail + grafiekdata, agent-paneel, chat, Telegram, meldingen, bewaking).

## Afgerond
- [x] Voorstel structuur, database-schema en faseplan (akkoord gekregen).
- [x] **Fase 0 — basis**
  - `.env`-validatie (`src/config/env.js`), YAML-config (`config/*.yaml`, gevalideerd in `src/config/files.js`)
  - SQLite (WAL) + migratie-runner + `001_init.sql`; quick_check bij opstart (bij corruptie: duidelijke fout + exit)
  - Login: bcryptjs (12 rondes), sessies in SQLite (hash van sessie-ID), cookie `__Host-nova_sid` (httpOnly, Secure, SameSite=Strict, glijdend 7 d), rate limit via `login_attempts` (5/naam, 20/IP per 15 min), CSRF-token (`X-CSRF-Token`) + Origin-check, helmet met nonce-CSP, API-limiet 300/min/IP
  - `scripts/create-user.js` (wachtwoord verborgen gevraagd, min. 12 tekens; bestaande naam = wachtwoord resetten + alle sessies uitloggen)
  - Agent-architectuur: `core/agentContract.js` (validatie + normalisatie), `core/agentLoader.js` (laadt elk `src/agents/*.js` behalve `_*`), `core/plan.js` (topologische niveaus, cyclus-/onbekende-dep-detectie), `core/nova.js` (orchestrator: parallel per niveau, time-out per agent, fouten geïsoleerd, afhankelijken overgeslagen, resultaten + duur + fouten in DB), `core/aiQueue.js` (1 tegelijk, prioriteit, time-out), `scoring/aggregate.js` (voorlopige gewogen combinatie)
  - `src/agents/_template.js` + stubs radar/trendline/pulse/sentinel (geven eerlijk "nog niet gebouwd" terug, geen verzonnen data)
  - Planner (croner, Europe/Brussels): volledige ronde (`ANALYSIS_CRON`), radar elke 15 min, pulse elke 30 min, opschonen elk uur; hartslag per taak in `heartbeats`
  - API: `/api/auth/{login,logout,me}`, `/api/agents` (GET, PATCH aan/uit + gewicht), `/api/runs` (POST = "Nu vernieuwen", GET lijst/detail), `/api/system`; publieke `/health`
  - UI (PWA-shell, Preact+htm zonder build): login, Dashboard (laatste ronde, ontbrekende agents, "Nu vernieuwen"), Agents-pagina (aan/uit, gewicht, laatst gedraaid, duur, fouten, laadfouten), Systeem-pagina (RAM, schijf, Ollama, AI-wachtrij, taken 🟢🟠🔴); disclaimer op elke pagina; mobiel getest (375 px)
  - Docker: multi-stage `Dockerfile` (non-root, healthcheck), `docker-compose.yml` (app op 127.0.0.1, read-only fs; ollama zonder poorten met 6g/3 cpus + NUM_PARALLEL=1/MAX_LOADED_MODELS=1/KEEP_ALIVE=5m; litestream-sidecar), `docker/litestream.yml`
  - README: installatie, Caddy, beveiligingscontroles (Ollama-poort), audit, Litestream-herstel, "Zelf een agent maken"

- [x] **Beveiliging** (sectie uit de opdracht + controle van de bestaande code)
  - **Gevonden en hersteld:** (1) de loginlimiet was te omzeilen met gelijktijdige pogingen (60 van 60 wachtwoorden getest bij limiet 5), doordat pas ná de bcrypt-controle geteld werd → poging wordt nu eerst gereserveerd (`loginLimiter.reserve`); (2) 5 foute pogingen van eender wie sloten de gebruikersnaam voor iedereen → nu 5 per adres+naam, 20 per adres, 50 per naam; een geslaagde login wist alleen de teller van dat adres; (3) sessies hadden geen maximale levensduur → `SESSION_MAX_DAYS` (30); (4) een willekeurige cookie volstond om 6 MB te laten inlezen op `/api/chat` → nu enkel met geldige sessie; (5) wachtwoorden > 72 bytes worden geweigerd bij aanmaken (bcrypt negeert de rest); (6) bij een onbekende naam wordt die niet meer gelogd
  - **Tweestapsverificatie** (was "optioneel", nu gebouwd): TOTP zelf geschreven (`auth/totp.js`, getest met de RFC 6238-voorbeelden), migratie `011_security.sql`, codes eenmalig, ±30 s speling, 10 herstelcodes (enkel hash), instellen/uitzetten/nieuwe codes vragen opnieuw het wachtwoord (zelfde limiet; foutcode 400/429 zodat de app niet "uitlogt"), inschakelen/uitzetten logt andere sessies uit. Login in twee stappen (`totpRequired`, alleen na een juist wachtwoord). Noodgeval: `create-user.js <naam> --zonder-2fa`
  - **UI:** kaart "Beveiliging" op de Systeem-pagina (2FA + ingelogde apparaten, andere uitloggen), codeveld op de loginpagina. API `/api/security`. Service worker-cache → `nova-shell-v8`
  - **Aanvulling 2026-12-13:** back-up downloaden en terugzetten vragen wachtwoord + 2FA-code (`auth/reauth.js`, gedeeld met `/api/security`; download = `POST /:name/download` → eenmalige link van 60 s, gebonden aan de sessie). 2FA-sleutel versleuteld met AES-256-GCM (`auth/secretBox.js`), sleutel in `data/secret.key` (niet in back-ups); leesbare sleutels worden bij de start versleuteld (+ `VACUUM`). Ontbreekt de sleutel, dan werken enkel herstelcodes en zegt de Systeem-pagina waarom. Service worker-cache → `nova-shell-v9`
  - **Docker:** app met `cap_drop: [ALL]` en `pids_limit`; `docker compose config` geldig
  - **Opdracht-eisen nagekeken:** login, Ollama zonder poort, app enkel op 127.0.0.1, `.env`/database/back-ups niet in git (geen echte sleutels in de git-geschiedenis; alleen nep-testtokens), helmet, validatie, CSRF, `npm audit` (0 kwetsbaarheden). Tests bewaken nu ook compose en `.gitignore`/`.env.example`
  - In de browser getest met wegwerpdata: instellen, herstelcodes, inloggen met herstelcode, 375 px

- [x] **Fase 10 — Mijn portfolio (handmatig)**
  - Migratie `010_portfolio.sql`: `transactions`, `position_settings` (stop/doel), `position_status`, `position_status_log` (365 d; transacties blijven altijd)
  - `portfolio/ledger.js`: gemiddelde aankoopprijs incl. kosten, verkopen met gerealiseerd resultaat, EUR én USD met de koers van de transactiedag (`fx.eurUsdOn`, anders laatst bekende koers, gemarkeerd als schatting). Verkopen meer dan je bezit wordt geweigerd, ook bij verwijderen van een aankoop
  - `portfolio/status.js` (pure functie): 🔴 stop bereikt, dagslot onder steun (≥ 2× getest, berekend 5 dagen eerder) of onder het invalidatieniveau van toen, trendbreuk onder EMA200 (binnen 10 dagen), zwaar negatief nieuws (enkel nieuwsbronnen, trefwoord + negatief + enkel die munt, niet BTC/ETH), pump & dump die ≥ 15 % zakt · 🟠 momentum, sentiment, steun/stop dichtbij, langer onder EMA200, VERMIJDEN/hoog risico, unlock ≤ 14 d, twijfelnieuws · ⚪ bij ontbrekende of oude data. Drempels in `scoring.yaml` → `portfolio`
  - `portfolio/service.js`: controle elk kwartier (`portfolio.bewaking`, 3/18/33/48) en na elke volledige ronde, nooit twee tegelijk; slechter = meteen, beter = pas na 2 u; Telegram bij wissel naar 🟠/🔴 met reden en vier keuzes met voor-/nadeel; stop/doel één melding (ook bij een uitschieter in de uurcandles); mislukt versturen wordt herhaald; posities in de dagelijkse samenvatting
  - Chat: `portfolio/parse.js` herkent "Ik heb 0,5 SOL gekocht aan 180 dollar" met vaste regels (geen AI), vraagt wat ontbreekt, en slaat pas op na **Bevestigen** (`POST /api/chat/:id/confirm`, één keer). Vragen over "mijn crypto" krijgen de posities mee (zonder nieuwskoppen)
  - UI: pagina **Mijn crypto** (💼; overzicht, invoer, posities met status/reden/keuzes/stop-doel/geschiedenis, transacties met bevestigd verwijderen), kaart "Jouw positie" op de muntpagina, onderste navigatie met korte labels. Service worker-cache → `nova-shell-v7`
  - API `/api/portfolio` (GET, `POST/DELETE transactions`, `PUT settings/:coin`, `POST check`) met CSRF en validatie
  - In de browser getest met wegwerpdata: overzicht, keuzes, te grote verkoop (foutmelding), verkoop, stop-validatie en -status, invoer via de chat met bevestigen, muntpagina, 375 px zonder horizontaal scrollen

- [x] **Fase 9 — Uitgebreide uitleg**
  - **Waarom-sectie** op de muntpagina (`explain/why.js`, pure functie zonder AI; `explain/service.js` verzamelt de gegevens; in `GET /api/coins/:coin` als `why`): wat er nu gebeurt (trend, momentum, volume, sentiment met cijfers), altijd **beide** kanten (stijgen/dalen, uit technische analyse over 1d/4h/1h, volume, sentiment, 7d en Sentinel-risico's), scenario's boven weerstand / onder steun + vervalniveau, letpunten (wat het advies verandert, EMA200, RSI, MACD, BTC) + komende events, en zekerheid (factoren en agents per richting, redenen voor de betrouwbaarheid, trefkans van dit adviestype per meetmoment naast toeval; gecachet tot er nieuwe uitkomsten zijn). Verouderde of ontbrekende data wordt gemeld
  - **Volume** in de Waarom-sectie komt van de laatste volledige dagcandle t.o.v. de 20 dagen ervoor
  - **"?"-icoontjes** (`public/js/glossary.js` + `components/term.js`): één zin per term, onderaan het scherm; automatisch in de teksten (eerste keer per kaart) en vast bij indicatoren, niveaus, score/betrouwbaarheid/risico, dashboard-legenda en Track record. De server gebruikt dezelfde woordenlijst voor de chat. Events verhuisden van de sentiment-kaart naar de Waarom-sectie
  - **Doorvragen in de chat:** de Waarom-uitleg gaat per genoemde munt mee (korter bij meerdere munten); begrippen → woordenlijst; een vraag zonder muntnaam met een verwijzing, begrip of vraagwoord gaat over de munt van het vorige antwoord (niet bij algemene vragen); systeemregels voor "zal hij stijgen?"; antwoord zonder AI volgt de vraag (redenen, scenario's, letpunten, zekerheid, begrip). Vraagknoppen in de Waarom-sectie vullen de chat vooraf in (je verstuurt zelf)
  - **Hersteld:** koppen van Reddit/Bluesky/RSS gingen via de redenen van Pulse en de macro-waarschuwing van Sentinel toch naar Ollama (rapport en chat), terwijl dat nooit de bedoeling was (prompt injection). `llm/untrusted.js` filtert ze uit alle AI-invoer; op het scherm blijven ze zichtbaar
  - Nieuw: `OLLAMA_NUM_CTX` (standaard 8192) op elke Ollama-aanvraag. Service worker-cache → `nova-shell-v6`
  - In de browser getest met wegwerpdata (Ollama uit): Waarom-sectie, "?"-uitleg (ook op 375 px, geen horizontaal scrollen), vraagknop → chat

- [x] **Fase 8 — Zelflerend systeem**
  - **Kenmerken per signaal** (migratie `009_learning.sql`, kolom `signals.features_json`, ±0,7 kB): deelscore/betrouwbaarheid/gewicht per agent, Trendline-factoren per timeframe, risicofactoren + Sentinel-gewicht, munttype, marktfase, en losse metingen (F&G, sentiment, mention-ratio, RSI 1d, 7d-verandering). Zo kan een oud signaal later **exact nagerekend** worden met andere gewichten (`learning/features.js` → `simulateScore`, getest tegen de echte engine met en zonder geleerd model), ook nadat `agent_results` na 30 dagen opgeschoond is. Oudere signalen (zonder kenmerken) tellen niet mee
  - **Geleerd model = vermenigvuldigers** op bestaande gewichten (`learning/segments.js`): `agent.<naam>` (radar, trendline, pulse én elke nieuwe agent), `trend.<factor>` (trend, structuur, momentum/RSI, MACD, Bollinger, divergentie, volume, niveaus) en `risk.<factor>` (alle 9 Sentinel-factoren). Per segment `alle` → `groot`/`meme` → `<type>|<stijgend|dalend|zijwaarts>`; opzoeken van specifiek naar algemeen. Marktfase uit de BTC-trend op 1d (zelfde bron als Sentinel). Toegepast in de signaal-engine (agent-gewichten per munt), Trendline (`analyzeTimeframe(..., { weights })`, gedeelde `scoreFromFactors`/`combineTfScores`) en Sentinel (factorgewichten, max. 1). `context.model` voor agents
  - **Leer-job** (`learning/learner.js`, pure functie; `leren.nachtelijk`, `LEARNING_CRON` = 03:00): uitkomst op 72 u; per munt max. één signaal per 72 u (uitdunnen); rangcorrelatie (Spearman, gewogen) met het rendement, voor risicofactoren met de max. daling. Stap bij |t| ≥ 2 (halve stap; volle stap vanaf t = 3), "weinig voorspellend" (halve stap omlaag) enkel met ≥ 60 metingen én samenhang + 1 standaardfout < 0,10. ±10 % per keer, grenzen ×0,25–×2,5, min. 30 metingen per segment, daarna min. 30 nieuwe metingen. Specifieker segment krijgt alleen een eigen waarde als het afwijkt van het algemenere (anders erven). **Walk-forward:** leren op oudste 70 %, toetsen op nieuwste 30 % (leer-signalen waarvan het venster in de toets loopt vallen weg); enkel overnemen als de samenhang score↔rendement op de toets strikt beter is. Alles instelbaar in `scoring.yaml` → `learning` (gevalideerd, horizon moet een gemeten horizon zijn)
  - **Feedback** 👍/👎 + opmerking (≤ 280 tekens) per signaal (`feedback`-tabel, `PUT/DELETE /api/feedback/:signalId`); telt als nep-meting met gewicht 0,3 (samen max. de helft van de echte metingen), alleen voor richting-knoppen, nooit in de toets
  - **Versies** (`model_versions`, startmodel v1 via de migratie; signalen dragen `v<id>`): nieuwe versie bij overname; **terugzetten** = nieuwe versie met de gewichten van een oude (bevestiging + CSRF), daarna wacht hij op nieuwe metingen. **Pauzeren** via `settings`. Elke run in `learning_log` (365 dagen) met metingen per segment
  - **Pagina "Geleerd"** (🧠, `#/geleerd`, `GET /api/learning`): huidig model met uitleg in gewone taal (zinnen uit de cijfers, geen AI) en tabel van aanpassingen, laatste run + toetsresultaat, "Nu leren", pauzeren, "Wat is voorspellend?" per segment, alle versies met terugzetknop, jouw feedback, logboek, "Hoe leert Nova?". Muntpagina: duimpjes bij het signaal en eerdere signalen, modelversie. Agents-pagina: geleerde vermenigvuldiger. Telegram-melding bij een nieuw model + regel in de dagelijkse samenvatting; chat kent "wat heb je geleerd". Service worker-cache → `nova-shell-v5`
  - In de browser getest met wegwerpdata (1000 nepsignalen): overname (15 aanpassingen), uitleg, factortabel, terugzetten (UI), feedback met opmerking, Agents-pagina, mobiel (375 px)

- [x] **Fase B — Back-ups**
  - `backup/snapshot.js`: SQLite backup-API → tijdelijk bestand → `journal_mode=DELETE` (één bestand) → `integrity_check` → pas dan de definitieve naam. Map `BACKUP_DIR` (Docker: `/backups` ← `BACKUP_PATH`), taak `backup.dagelijks` (`BACKUP_CRON`, 04:00), inhaalback-up bij de start als de laatste > 26 u oud is
  - `backup/files.js`: retentie 7 dagelijkse + 4 wekelijkse (de 4 weken vóór de dagelijkse reeks) + 3 veiligheidskopieën; snapshots van vandaag en gisteren blijven altijd (een handmatige back-up verdringt die van vannacht niet); opruimen alleen na een geslaagde back-up
  - `backup/restore.js`: bij de start automatisch herstel vanaf de nieuwste **geldige** snapshot als de database corrupt, leeg of verdwenen is (niet bij rechten- of schijffouten); stuk bestand → `data/corrupt/`. Handmatig terugzetten = klaarzetten (`restore-pending.json`) + herstart, met veiligheidskopie vooraf; sessies en bewakingstoestand worden gewist
  - Meldingen: back-up mislukt (cooldown 6 u), automatisch hersteld, teruggezet, terugzetten mislukt
  - API `/api/backups` (lijst, nu maken, downloaden, terugzetten met bevestiging + CSRF), kaart "Back-ups" op de Systeem-pagina, `npm run restore`, README-sectie incl. kopie naar een tweede apparaat. Service worker-cache → `nova-shell-v4`
  - Lokaal in de browser getest (met wegwerpdata): maken, terugzetten met herstart en opnieuw inloggen, automatisch herstel na een bewust stukgemaakte database, mobiel

- [x] **Fase 7 — Automatisatie & meldingen** + **Fase 14, punt 3 — hartslag-bewaking**
  - **Planning:** koersen (Radar) elke 15 min, sentiment (Pulse) elke 30 min, uitkomsten elk half uur stonden er al; de volledige analyse draait nu **elk uur** (`ANALYSIS_CRON` stond op elke 3 uur), de dagelijkse samenvatting om 08:00 (`DAILY_SUMMARY_CRON`, Europe/Brussels) en de bewaking elke minuut. Het interval van elke taak komt uit zijn cron-planning (`scheduler.list()` → `intervalMs`)
  - **Telegram** (`src/notify/telegram.js`): enkel verzenden (de app luistert nooit, dus geen commando-kanaal), platte tekst (geen opmaak die een bericht kan breken), time-out 10 s. Het token zit in de URL van de Telegram-API en wordt daarom uit **elke** foutmelding, log en API-antwoord gehaald (getest voor HTTP-fout en netwerkfout). `.env`: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, met formaatcontrole bij opstart. Zonder Telegram werkt alles door; meldingen worden dan bewaard met status "niet verstuurd" en zijn zichtbaar op de Systeem-pagina
  - **Meldingen** (`notify/alerts.js`, tekst uit het rekenmodel, niet uit de AI; na elke volledige ronde, buiten de ronde-lock, een fout daar raakt de ronde niet): (1) nieuw sterk signaal = KOPEN OVERWEGEN terwijl het vorige signaal van die munt dat niet was, met score, betrouwbaarheid, risico, instapzone/stop/doelen, voor/tegen en waarschuwingen; cooldown 12 u per munt; (2) pump & dump-waarschuwing van Pulse, met uitdrukkelijk "geen koopsignaal", cooldown 24 u; (3) dagelijkse samenvatting: aantal per advies, beste kansen, waarschuwt als de laatste analyse > 6 u oud is, en of de app zelf in orde is; één per dag (dagsleutel in de tijdzone van de app, niet UTC)
  - **Dedup:** tabel `notifications` (migratie `008_notifications.sql`): zelfde sleutel binnen de cooldown wordt niet nog eens gestuurd; een mislukte poging telt niet mee, zodat die opnieuw mag. Bewaard 90 dagen
  - **Hartslag-bewaking** (`core/monitor.js`, elke minuut): taken (te laat = 🟠 vanaf 1,5× het interval of bij een mislukte laatste poging, 🔴 vanaf 2× + 10 min), databronnen (`source.*`-hartslag; 🔴 na `MONITOR_SOURCE_FAIL_MINUTES`, standaard 60), Ollama (🔴 na `MONITOR_OLLAMA_MINUTES`, standaard 5), schijf (🔴 vanaf `MONITOR_DISK_PCT` = 90 % of < 500 MB vrij, met 2 punten marge om niet heen en weer te springen), database. Per probleem **één** Telegram-melding en één "opgelost"; de toestand staat in `monitor_state`, dus een herstart geeft geen dubbele meldingen. Mislukt het versturen, dan een nieuwe poging na 5 min (niet elke minuut). Direct na een start tellen taken vanaf het opstartmoment, zodat een app die even uit was geen vals alarm geeft. Een niet meer bestaande taak laat geen toestand achter
  - **UI:** Systeem-pagina heeft een kaart "Bewaking" (alle taken, bronnen, Ollama, schijf, database met 🟢/🟠/🔴 en uitleg) en "Meldingen (Telegram)" (status, testknop, laatste meldingen); de taakstatus gebruikt dezelfde niveaus. Service worker-cache → `nova-shell-v3`
  - **`/health`** (publiek, bestond al): geeft nu ook `problems` (alleen het aantal) en `status: "degraded"` bij een 🔴. Blijft HTTP 200 zolang de database werkt, zodat de Docker-healthcheck de container niet herstart om bv. een Ollama-storing
  - README: sectie "Meldingen via Telegram en bewaking" (bot maken, chat-id, tabel met drempels); `.env.example` bijgewerkt

- [x] **Fase 6 — UI**
  - **Dashboard:** overzichtstabel van alle gevolgde munten (`GET /api/overview`, één aanroep): advies, score, betrouwbaarheid, risico, prijs, 24u-verandering en sentiment-pijl (↑ ≥ +15, ↓ ≤ −15, → ertussen, — bij te weinig berichten). Sorteren op elke kolom; filters (advies, meme coins, grote munten, positief sentiment) + zoeken; munten zonder signaal staan er ook (zonder verzonnen advies). Bovenaan hoe oud signalen/koersen/sentiment zijn; de Markt-kaart toont per bron wanneer ze laatst lukte (de oude prijzentabel is vervangen door het overzicht)
  - **Muntdetail** `#/munt/BTC` (`GET /api/coins/:coin` en `/:coin/chart?tf=1h|4h|1d`): grafiek met TradingView `lightweight-charts` (gratis, vaste versie 4.2.3, lokaal geserveerd via `/vendor`), EMA20/50/200 (server-side met onze eigen indicatoren), steun/weerstand en pijlen alleen waar het advies **veranderde** (WACHTEN toont geen pijl); daaronder signaal + uitleg van Nova, indicatoren (1d), sentiment-feed met bron en link (enkel http(s)), events, bijdrage per agent, eerdere signalen en per bron "laatst bijgewerkt"
  - **Agent-paneel** (`GET /api/agents/panel`, op de Agents-pagina): Nova + elke agent met wat hij nu doet (bezig / wacht / uit / laatste run mislukt) en een conclusie uit zijn laatste resultaten (aantal munten, gem. score en betrouwbaarheid, meest positief/negatief, waarschuwingen), samengesteld in code zonder AI
  - **Chat met Nova** (`/api/chat`, tab 💬): vraag → de code zoekt de gegevens bij de vraag (genoemde munten ook in kleine letters, overzicht, track record, agents, markt) → vaste JSON naar Ollama → antwoord (voorrang op rapporten in de AI-wachtrij). Antwoord loopt op de achtergrond (`pending` → `done`, pagina pollt), dus een trage CPU houdt geen HTTP-verzoek open en herladen verliest niets; één vraag tegelijk (409). Zelfde cijfercontrole als bij rapporten: getallen die niet in de gegevens of de vraag staan krijgen een waarschuwing. Ollama uit of fout → antwoord uit de gegevens zelf, met de reden. Bij VERMIJDEN gaan geen instap/stop/doelen mee. Berichten van Reddit/RSS (niet-vertrouwd) gaan nooit naar het model
  - **Foto van een grafiek**: PNG/JPEG/WebP ≤ 4 MB, in de browser verkleind tot 1280 px, server controleert type én magic bytes, gaat naar `OLLAMA_VISION_MODEL`, wordt **niet bewaard**; antwoord is gemarkeerd als indruk met niet-gecontroleerde cijfers. Alleen `/api/chat` mag een grote body (6 MB, en enkel mét cookie); de rest blijft 100 kB
  - Migratie `007_chat.sql` (`chat_messages`, bewaard 90 dagen, "Gesprek wissen"); een herstart sluit onderbroken antwoorden af. Service worker-cache → `nova-shell-v2`
  - Disclaimer "Geen financieel advies. Jij beslist." stond al op elke pagina; blijft. Mobiel (375 px) en desktop bekeken in de browser met nepdata; README-sectie "De app gebruiken"

- [x] **Fase 5 — Accuraatheid meten**
  - Migratie `006_outcomes.sql`: `signal_outcomes` (per signaal × horizon: begin-/eindkoers, rendement, max. stijging/daling, stop/doel eerst geraakt, status `ok`/`no_data`) en `backtests`. "Raak" wordt bewust niet opgeslagen maar berekend uit de config, zodat een aangepaste definitie ook voor oude uitkomsten geldt. Signalen blijven bewaard (geen opschoning)
  - `accuracy/outcomes.js` (pure functie): koersen uit de 1u-candles (slot van de laatst gesloten candle op signaal- en meetmoment, dus geen vooruitkijken); te veel gaten (< 50 % van de candles) of geen candle binnen 2 u → `no_data`, nooit schatten; bij stop en doel in dezelfde candle telt de stop
  - `core/outcomeChecker.js`: elk half uur (`accuracy.uitkomsten`, hartslag) 24 u / 72 u / 7 d na het signaal meten; wacht 30 min + `graceHours` (6 u) op Radar-candles voordat een uitkomst `no_data` wordt; idempotent
  - `accuracy/stats.js`: vaste definities van "raak" in `config/scoring.yaml` → `accuracy` (KOPEN ≥ +0,5 %, VERMIJDEN ≤ 0 %, WACHTEN binnen ±2/4/7 %); trefkans per adviestype, betrouwbaarheidsniveau, soort munt (groot/meme) en munt; elk afgezet tegen de **toeval-basis** (kans dat een willekeurig signaal raak was) met een z-toets → "beter dan toeval / als toeval / slechter dan toeval / te weinig data" (min. 30 metingen); eerlijke samenvattingszin bovenaan
  - `GET /api/accuracy` + pagina **Track record** (nieuwe tab, getest op 375 px): oordeel, uitleg "Hoe wordt dit gemeten?", tabellen per meetmoment, stop/doel-verdeling, laatst gemeten, laatste backtest
  - `src/backtest/engine.js` + `scripts/backtest.js` (`npm run backtest`, `--coins --days --hold --fee --slippage --save --json`): echte Trendline + signaal-engine per dag op ≤ 1000 dagcandles van Binance; (1) trefkans per adviestype met dezelfde definities (deelsteekproef elke 7 dagen tegen overlap), (2) long-only strategie met fee + slippage naast kopen en houden (rendement, max. daling, tijd in markt, per munt). Resultaat opslaan met `--save`
  - Echt getest: backtest op BTC/ETH/SOL/DOGE (2024-09 t/m 2026-11): strategie ≈ +0,5 % tegen −14,6 % voor kopen en houden, maar slechts 4 % van de tijd in de markt (in een dalende markt wint contant geld al van houden) en maar 8 koopsignalen in de steekproef → te weinig data. Enkel VERMIJDEN na 1 dag deed het beter dan toeval (66 % tegen 58 %); de rest was niet van toeval te onderscheiden. De pagina in de browser getest met nepdata (geen echte signalen beschikbaar)

- [x] **Fase 4 — Sentinel (risico) & signaal-engine + rapport (Nova)**
  - `agents/sentinel.js`: risico 0–1 per munt uit 9 factoren (volatiliteit/ATR, liquiditeit, meme, BTC-trend, Fear & Greed-extremen, unlock ≤ 14 d, macro ≤ 3 d, pump & dump, extreme 24u-beweging), gecombineerd als 1 − Π(1 − gewicht × factor); ontbrekende data telt niet en verlaagt de betrouwbaarheid
  - Agent-contract: nieuw veld `optionalDeps` (Sentinel draait ná Pulse maar wordt niet overgeslagen als Pulse faalt); `newAgentWeight` uit `scoring.yaml` geldt nu voor agents zonder eigen `defaultWeight`
  - `scoring/engine.js` + `scoring/tradeLevels.js`: basisscore (gewogen, zonder Sentinel) − risico-aftrek; advies met harde regels (forceAvoid, blockBuy, minConfidence, geen technische data, risico/rendement); `why` toont welke regel besliste; instapzone/stop/doelen/invalidatie/horizon uit ATR + steun/weerstand; top 3 redenen voor/tegen (bij hoog risico eerst de risico's)
  - `config/scoring.yaml` volledig uitgewerkt en gevalideerd (ontbrekende secties → standaard, inconsistente drempels → duidelijke fout)
  - Migratie `005_signals.sql` (`signals` — bewust zonder cascade, blijft bewaard voor fase 5; `reports`) + `db/repos/signals.js`
  - `core/reporter.js`: rapport ná de ronde, buiten de lock, via de AI-wachtrij; Ollama `chat` met JSON-schema en temperatuur 0,2; controle op verzonnen cijfers (NL/EN-notatie, procenten, afronding), ander advies, HTML; één herkansing met foutmelding, daarna template; max. 6 AI-uitleggen per ronde (opvallendste eerst), rest template; cache bij zelfde advies en < 5 punten verschil (alleen als de niveaus in de oude tekst nog kloppen); 2 technische fouten na elkaar → rest van de ronde zonder AI; nieuwe ronde tijdens het schrijven → alleen de nieuwste volgt
  - `GET /api/signals` en `/api/signals/:coin`; Dashboard: kaart "Signalen" (advies, score, betrouwbaarheid, risico; details per munt met redenen, niveaus, waarschuwingen en "waarom") en "Rapport van Nova" (met bron: AI / automatisch / hergebruikt); bij VERMIJDEN geen instap/stop/doelen in beeld
  - Echt getest: volledige ronde met alle 4 agents tegen de echte bronnen (26 signalen, ±78 s, waarvan Radar ±77 s bij een lege database) en het Dashboard in de browser op 375 px

- [x] **Fase 3 — Pulse (nieuws & sentiment)**
  - `sources/rss.js` (eigen RSS/Atom-parser, geen dependency; CDATA, escaped HTML, entiteiten), `sources/social.js` (Reddit via officiële OAuth-API, Bluesky via XRPC (createSession + searchPosts/getAuthorFeed), CryptoPanic) — alles via de gedeelde HTTP-client (cache, rate limit, backoff, stale-on-error, hartslag `source.<naam>`)
  - `sentiment/`: `lexicon.js` (woordenlijst + ontkenning/versterkers/vervoegingen), `tickers.js` (`$TICKER`, hoofdletter-ticker, naam; dubbelzinnige woorden zoals LINK/NEAR/SUI enkel met `$` of volledige naam), `noise.js` (alleen link, spam/shill-woorden, >4 munten, account <7 d, duplicaten), `spikes.js` (mention-spike ≥3× gemiddelde en ≥8 posts, min. 3 dagen historie; pump & dump = hype zonder nieuws én zonder volumestijging), `events.js` (unlock/macro/conferentie/upgrade/listing uit RSS; datum enkel als ze in de tekst staat)
  - Migratie `004_pulse.sql` (`posts` 14 d, `mentions_daily` 90 d, `events`) + `db/repos/pulse.js`; opschonen in het uurlijkse onderhoud
  - `agents/pulse.js`: gewogen sentiment per munt over 24 u (bronweging uit `accounts.yaml`; krimpt naar 0 bij weinig data; geen score bij < 2 berichten of totaalgewicht < 3), betrouwbaarheid max ±0,6 (hoger met meer soorten bronnen), pump & dump → positieve score ×0,4 + waarschuwing; `meta` met bronstatus, overgeslagen bronnen (+reden), spikes, pump&dump-munten; alleen een fout als álle bronnen falen
  - `GET /api/pulse` (scores, events, recente berichten; enkel http(s)-links) + kaart "Nieuws & sentiment" op het Dashboard
  - Echt getest tegen de 4 RSS-feeds (CoinDesk, Cointelegraph, Decrypt, The Block): ±110 artikelen, ±50 bewaard, 5 events, volledige Nova-ronde in 0,5 s

- [x] **Fase 2 — Trendline** (vóór fase 1 gebouwd op verzoek)
  - `src/analysis/indicators.js`: SMA, EMA, RSI (Wilder), MACD(12,26,9), Bollinger, ATR, volume-ratio (pure functies, getest o.a. tegen het StockCharts-RSI-voorbeeld)
  - `src/analysis/structure.js`: swing highs/lows, trend (hogere toppen/bodems, 0,3 % tolerantie), steun/weerstand-clustering, RSI/prijs-divergentie
  - `src/analysis/technical.js`: `analyzeTimeframe` (score -100…+100, betrouwbaarheid, redenen NL, factoren) en `combineTimeframes` (1d 0,45 / 4h 0,35 / 1h 0,2 + overeenstemming als extra factor)
  - `src/agents/trendline.js`: leest candles uit `context.candles`, laat munten zonder data weg, verouderde candles → waarschuwing + lagere betrouwbaarheid; `meta.levels` (ATR, steun, weerstand per munt) voor Sentinel
  - Migratie `002_candles.sql` + `db/repos/candles.js` (`saveMany`, `get`, `newestTime`); Nova geeft `context.candles` mee aan elke agent

- [x] **Fase 1 — data-laag**
  - `src/sources/http.js`: gedeelde client met cache (ttl), identieke verzoeken delen één call, rate limit per bron, backoff bij 429/5xx/netwerkfout (Retry-After gerespecteerd, 429 pauzeert de hele bron), stale-on-error, hartslag `source.<naam>`
  - `sources/binance.js` (klines, paren, 24u-ticker; tweede host `data-api.binance.vision` als reserve), `coingecko.js` (markets, global, OHLC-fallback; optionele `COINGECKO_API_KEY`), `macro.js` (Fear & Greed, EUR/USD via Frankfurter), `index.js`
  - Migratie `003_market.sql` (`market_snapshots`, `global_metrics`) + `db/repos/market.js`; opschonen na 90 dagen
  - `agents/radar.js`: Binance-paren controleren (ontbrekend → CoinGecko-fallback), marktdata (CoinGecko, noodoplossing Binance-ticker), BTC-dominantie/F&G/EUR-USD, candles 1h/4h/1d incrementeel bijwerken, voorlopige marktscore (max ±60, lage betrouwbaarheid), eerlijke `meta.missing`; gooit enkel een fout als álle bronnen falen
  - `GET /api/market` + "Markt"-kaart op het Dashboard (prijzen, 24u/7d, bronnen met "laatst bijgewerkt")
  - Echt getest tegen de publieke API's (alle 7 aanroepen OK). HYPE heeft wél een Binance-paar (`HYPEUSDT`, aangepast in `coins.yaml`); FARTCOIN en SPX staan niet op Binance-spot → CoinGecko-fallback
  - Fallback-candles (zonder volume, ±48 1h / ±180 4h / ±30 1d) zijn te weinig voor EMA200 en deels voor Trendline (min. 60): die munten krijgen dan een waarschuwing of geen technische score

- [x] **Fase 14 — Nepgeld-modus, verlieslimiet, PWA** (2026-12-13; punt 3 was al klaar)
  - Migratie `012_protection.sql` (`paper_accounts`, `paper_trades`, `paper_equity`, `loss_pauses`, `push_subscriptions`)
  - **Nepgeld** (`paper/service.js`, `scoring.yaml` → `paper`): rekening `auto` volgt de signalen (taak `nepgeld.volgen` 4/19/34/49 en na elke ronde), rekening `oefen` voor eigen nep-trades; fee + slippage, naast BTC kopen en houden; standaardmodus `nepgeld` met balk bovenaan; oordeel pas na 90 dagen en 20 afgesloten trades
  - **Verlieslimiet** (`guard/limits.js`, `guard/shownSignals.js`): per week/maand in € of %; vastgezette pauze tot de volgende periode; UI, chat en meldingen tonen KOPEN OVERWEGEN als WACHTEN, terwijl opslag, track record, leren en nepgeld de echte signalen houden; waarschuwing bij 4 trades binnen 60 min
  - **PWA**: PNG-iconen (192/512/maskable/apple-touch/badge), service worker herschreven (cache `nova-shell-v10`), Web Push zelf geschreven zonder dependency (`notify/webpush.js`, RFC 8291/8292, getest tegen het RFC-voorbeeld), alleen bekende pushdiensten, sleutels uit `.env` of `data/vapid.json`; offline toont het Dashboard de laatst geladen gegevens met tijdstip
  - API `/api/paper`, `/api/limits`, `/api/guard`, `/api/push` (met CSRF en validatie)
  - In de browser getest met wegwerpdata: nepgeld kopen, limiet instellen en bereiken, pauzebalk op Dashboard en muntpagina, pushkaart, offline herladen, 375 px zonder horizontaal scrollen; service worker registreert en activeert

- [x] **Fase 11 — Extra functies** (2026-12-13)
  - Migratie `013_extras.sql` (`scam_checks`, `watchlist`, `price_alerts`, `journal_reviews`, `weekly_reports`), geen nieuwe dependencies
  - **Scam-check** (`sources/scam.js`, `scam/`): GoPlus + DexScreener + GeckoTerminal, contract van gevolgde munten via CoinGecko (hoofdblockchain eerst), 7 controles met risicoscore, nooit "veilig"; ook in de chat. **Live getest** met PEPE (Ethereum), BONK (Solana) en zoeken
  - **Calculator** (`sizing/`, `scoring.yaml` → `sizing`), **watchlist** met alarmen (`watch/`, ook via de chat met bevestiging; taak `watchlist.alarmen` en na elke ronde)
  - **Dagboek** (`journal/`, terugblik na 7/30 dagen, patronen), **euro/dollar** (`money/currency.js`, knop bovenaan), **belasting** (`tax/`, CSV + zelf geschreven PDF), **weekrapport** (`weekly/`, zondag 19u + pagina)
  - In de browser getest met nepdata: watchlist, scam-check (live), weekrapport, dagboek, belasting, calculator, alarm via de chat, wisselen €/$, muntpagina, 375 px zonder horizontaal scrollen. Voorbeeld-PDF bekeken

- [x] **Fase 12 — Radar voor nieuwe munten** en **Fase 13 — Hype-modus** (2026-12-13)
  - Migratie `014_discovery.sql` (`radar_tokens`, `radar_outcomes`, `tokens`, `token_samples`, `token_alerts`, `hype_announcements`, `hype_history`), geen nieuwe dependencies, geen AI
  - **Radar** (`discovery/`, `sources/discovery.js`, taak `munten.ontdekken` in de AI-wachtrij): DexScreener-profielen + nieuwe GeckoTerminal-pools → na 24 u grof filter → scam-check → 🔴/⚠️/🟡; alleen 🟡 gemeld (max. 3/dag); nameting na 1/7/30 dagen stelt de drempels bij (alleen strenger dan de config)
  - **Hype** (`hype/`, taken `hype.aankondigingen` en `hype.volgen`): aankondigingen uit Pulse, officieel contract alleen uit ingestelde domeinen/Bluesky, max. 3 tokens van dichtbij, verkoopalarmen, na 14 dagen eruit; leer-job stelt de standaard trailing stop bij (15–25%)
  - Gevolgde tokens (buiten `coins.yaml`) staan op de watchlist, met eigen aankoopprijs voor de trailing stop
  - Live getest: ontdekken, grof filter, grondige controle en één hype-meting. In de browser met nepdata + een echt token: pagina's, volgen, hype-modus aan, 375 px

## Nog te doen
- [ ] Eerste installatie op de server en de punten hieronder

## Openstaand / niet geverifieerd
- **Fase 12 en 13 — wat niet geverifieerd is en beperkingen:**
  - Nog geen enkele token heeft live 🟡 gehaald, en de ronde is niet over echte 24 uur gelopen (tijd nagebootst). Drempels zijn een eerste inschatting; kijk na een week op de pagina "Nieuwe munten" hoeveel er doorkomen
  - GoPlus geeft voor gloednieuwe tokens vaak geen houderaantal: die halen dan geen 🟡. De gratis limiet (±30/min) is bij het testen een keer geraakt; zo'n token wordt de volgende ronde opnieuw geprobeerd
  - Niet gebouwd: CoinGecko "nieuw toegevoegd" (betalend), Telegram als bron, transfers naar exchanges (geen gratis bron), automatische unlock-schema's
  - Hype-detectie werkt op trefwoorden in Engelstalige (en enkele Nederlandse) teksten en is niet op een echte lancering getest. `domains`/`bluesky` per naam zijn leeg: zonder die wordt nooit een officieel adres gegeven
  - Verkoopalarmen zijn met nagemaakte reeksen getest, niet op een echte crash. Houders (makers/top 10) worden hoogstens elke 30 minuten ververst
  - Telegram-meldingen voor radar en hype niet tegen de echte API getest
- **Fase 11 — wat niet geverifieerd is en beperkingen:**
  - Scam-check live getest op Ethereum en Solana met grote bekende tokens; **niet** met een echte honeypot, een gloednieuw token of de andere blockchains. De drempels en gewichten in `scam/analyze.js` zijn een eerste inschatting
  - Liquiditeit: alleen wat GoPlus over de LP-houders weet; Uniswap v3/v4-posities worden daarmee niet beoordeeld
  - Telegram-meldingen voor alarmen en weekrapport niet tegen de echte API getest; `watch_*` en `weekly` alleen met tests
  - Weekrapport: niet met echte 7-daagse data in de browser bekeken (de demo had die niet); events alleen als ze met datum in het nieuws stonden
  - Euro-weergave van koersen en grafieken gebruikt de wisselkoers van nu, ook voor oude punten. Teksten die de server al schreef (bv. oude meldingen, AI-rapporten) worden niet omgerekend
  - Belasting: één methode (gemiddelde aankoopprijs), alleen wat handmatig is ingevoerd; geen staking/airdrops. Niet door een boekhouder nagekeken
  - Dagboek gebruikt dagslotkoersen, niet de prijs op het uur van de transactie
- **Fase B — niet geverifieerd of beperkingen:**
  - **Niet in Docker getest** (volume `/backups`, rechten uid 1000, herstart via `restart: unless-stopped`): de herstart is lokaal nagebootst met een lus. Bij een bestaande installatie eerst `chown 1000:1000` op de snapshotmap (README)
  - **Litestream na een herstel niet getest**: de app kan de sidecar niet herstarten; README en melding vragen `docker compose restart litestream`
  - Telegram-meldingen over back-ups alleen met een nep-notifier getest
  - Automatisch herstel gebeurt alleen **bij het opstarten** (`quick_check`); corruptie tijdens het draaien merk je doordat de nachtelijke back-up mislukt (melding), daarna herstarten
  - Er wordt automatisch uit de snapshots hersteld, niet uit Litestream (die kan recenter zijn: handmatig, zie README)
  - Back-ups zijn niet versleuteld; wie het bestand heeft, heeft alle gegevens
- **Afwijkingen van de opdracht in fase 3 (graag bevestigen):**
  - Sentiment via lexicon, **niet via Ollama** (opdracht: Ollama met lexicon als fallback). Reden: zuinige modus + de AI-wachtrij is traag; Pulse draait elke 30 min over honderden posts. Kan later als optionele verfijning bovenop de lexicon-score.
  - **Telegram als bron niet gebouwd** (kanalen lezen; de Telegram-bot voor meldingen bestaat wel sinds fase 7) (was optioneel; GramJS is zwaar en vraagt een interactieve login). `telegram:` in `accounts.yaml` wordt genegeerd met een melding.
  - Bluesky via directe XRPC-calls i.p.v. `@atproto/api`, en RSS met een eigen parser i.p.v. `rss-parser`: minder dependencies, zelfde protocol/bronnen.
- **Reddit en Bluesky zijn niet live getest** (geen sleutels beschikbaar). Alleen RSS is tegen echte servers getest; Reddit/Bluesky zijn getest met nep-antwoorden. Controleer na het invullen van de sleutels `meta.sources` op de Dashboard-kaart.
- Mention-spikes en pump & dump hebben ≥3 dagen geschiedenis nodig; tot dan staat er "te weinig geschiedenis". Volume-controle voor pump & dump werkt niet voor munten met CoinGecko-fallback-candles (geen volume) → dan staat er expliciet "volume kon niet gecontroleerd worden".
- Lexicon-sentiment ziet geen sarcasme of context (bv. een kop met zowel "slumps" als "surge"); daarom bescheiden gewicht en lage betrouwbaarheid. Fase 5/8 meten en stellen dat bij.
- **Docker-image nog niet gebouwd**: Docker Desktop draaide niet op de dev-pc. `docker compose config` is wel geldig. Eerste build op de server controleren.
- Binance-paren worden nu bij elke Radar-run gecontroleerd (`meta.badBinancePairs`); een ongeldig paar valt terug op CoinGecko.
- Radar draait elke 15 min als aparte ronde en deelt de globale Nova-lock. Geschatte duur eerste run: ±30 s (±75 Binance-calls met 4 tegelijk + ±6 CoinGecko-calls met 2,1 s tussenpoos); op de server controleren dat dit onder de agent-timeout (110 s) blijft.
- Nova-ronde gebruikt één globale lock: een snelle radar-run wordt overgeslagen als de volledige ronde loopt. Rapporten lopen sinds fase 4 wél buiten de lock.
- **Ollama/AI-rapport niet echt getest**: Ollama staat niet op de dev-pc. De rapportlogica is getest met een nep-Ollama (goede antwoorden, verzonnen cijfers, fouten, cache); echt gedrag met `gemma3:4b` (kwaliteit Nederlands, duur per uitleg op CPU, hoe vaak de controle afkeurt) nog controleren op de server. Ook de modellen-benchmark (2–3 kleine modellen) is nog niet gedaan.
- **Radar-duur bij een lege database ±77 s** (limiet 110 s): alle candles (300 per tf) moeten dan opgehaald worden. Latere runs zijn incrementeel. Op de server de eerste run controleren; zo nodig `timeoutMs` van Radar verhogen.
- Het scoringsmodel is nog niet gebacktest. In de testronde (bearish markt: BTC dalend, Fear & Greed 28) kregen 25 van de 26 munten VERMIJDEN — consistent met de data, maar de drempels/gewichten moeten in fase 5 (track record + backtest) bijgesteld worden.
- De risico-aftrek duwt ook al negatieve scores verder omlaag (bewust voorzichtig). Als dat te streng blijkt: in fase 5 overwegen om de aftrek enkel op positieve scores toe te passen.
- Lexicon-sentiment haalt soms een kop als "Bitcoin weakness erases September's bullish signal" bij de *voor*-redenen (netto positief woord). Bekende beperking van fase 3.

- **Fase 5 — wat nog niet gedaan is:** de opdracht zegt "gebruik die resultaten om de gewichten in de config bij te stellen". Dat heb ik bewust **niet** gedaan: er zijn nog geen live uitkomsten, en de backtest (zonder sentiment/risico, 4 munten, één dalende periode, 8 koopsignalen) is te dun om gewichten op af te stellen zonder te overfitten. Eerst een paar weken live signalen verzamelen; de leer-job (fase 8) doet dit gecontroleerd (min. 30 signalen, ±10 %, walk-forward).
- **De backtest is nog niet voor alle 26 munten gedraaid** (alleen 4 als test) en nog niet met `--save` opgeslagen. Draai `npm run backtest -- --save` op de server.
- Het model geeft zelden KOPEN OVERWEGEN (backtest: 8 van 456 waarnemingen; live-test 1 van 26 had dat al niet). Dat is consistent met een voorzichtig model, maar het betekent dat de trefkans van KOPEN OVERWEGEN lang "te weinig data" blijft. Overweeg in fase 8 of de drempel (`buy: 35`, `minConfidence: 0.45`) te streng is; niet nu bijstellen op ruis.
- Trefkans-toets gaat uit van onafhankelijke signalen; in werkelijkheid bewegen munten samen. "Beter dan toeval" is dus een indicatie, geen bewijs (staat zo ook op de pagina).
- Uitkomsten van munten met enkel CoinGecko-fallback-candles (±48 1u-candles, geen volume) kunnen vaker `no_data` worden; ze bouwen vanzelf op omdat Radar de candles bewaart.
- Pas gemeten uitkomsten zijn er 24 u na het eerste signaal; 7-daagse uitkomsten pas na een week. Tot dan toont de pagina "te weinig data" (bedoeld gedrag).

- **Fase 6 — afwijkingen en wat niet geverifieerd is:**
  - **Chat gebruikt geen "tool calling" van het model** (de opdracht noemt tool/functie-aanroepen naar de eigen API): de code kiest zelf de gegevens en geeft ze mee. Reden: kleine modellen (3–4B) zijn daar onbetrouwbaar in (staat ook in de eerste plan-tabel). Gevolg: de herkenning werkt op woorden (muntnamen/tickers, "markt", "track record", "agents"); een vraag die daar niet in past krijgt enkel het overzicht + markt. Bij een echt model kan dit bijgesteld worden
  - **Chat en vision zijn niet tegen een echte Ollama getest** (Ollama staat niet op de dev-pc): getest met een nep-Ollama (antwoorden, verzonnen cijfers, fouten, afbeelding → vision-model). Onbekend: kwaliteit van het Nederlands van `gemma3:4b`, duur per antwoord op CPU, of de cijfercontrole vaak (onterecht) waarschuwt, en of `gemma3:4b` een grafiek bruikbaar beschrijft. Een foto-indruk van een 4B-model is zwak; behandel dat als gokje, niet als analyse
  - **Grafiek alleen met nepdata bekeken** (willekeurige koersen, geen echte signalen). Zichtbaar geverifieerd: candles, EMA's, steun/weerstand, tijdframes, logo, mobiel. De signaalpijlen zijn enkel in een test op de API-data gecontroleerd (juiste candle, enkel adviesveranderingen), niet visueel
  - Radar bewaart 300 candles per timeframe; de grafiek toont de laatste 200, dus EMA200 is er enkel over het laatste deel (bij 1d: ±100 candles). Meer geschiedenis ophalen is een Radar-aanpassing (niet gedaan)
  - `lightweight-charts` zet zelf een `<style>` voor zijn TradingView-logo; onze strikte CSP (geen `unsafe-inline`) blokkeert dat (1 melding in de console). De logo-opmaak staat daarom in `app.css`. Bewust niet de CSP verruimd. Versie 4.2.3 vastgepind (5.x bestaat; niet nodig)
  - Overzichtstabel en muntpagina zijn niet getest met 26 echte munten en een lange Nova-ronde; sorteer-/filterstatus wordt niet onthouden na verversen
  - "Nu bezig"-status in het agent-paneel komt uit de huidige Nova-ronde; losse planner-runs (bv. Radar elke 15 min) worden pas zichtbaar via "laatste run"
  - Chatlimiet: enkel "één tegelijk" en de algemene API-limiet (300/min). Als de app ooit buiten je eigen login bereikbaar wordt, voeg een aparte chatlimiet toe

- **Fase 7 + bewaking — wat niet geverifieerd is of anders dan de opdracht:**
  - **Telegram is niet tegen de echte Telegram-API getest** (geen bot-token beschikbaar): getest met een nep-`fetch` (juiste URL/chat/tekst, fouten, token niet in meldingen). Klik na het invullen op "Stuur een testbericht" op de Systeem-pagina
  - De volledige analyse draait nu **elk uur** (volgens de opdracht; het was elke 3 uur). Dat is vaker rekenen en vaker Ollama (rapporten enkel voor munten waarvan het advies of de score duidelijk wijzigde). Een lege-database-ronde duurde ±78 s; de duur van een uurlijkse ronde plus rapporten op een echte server-CPU is niet gemeten. Te zwaar? Zet `ANALYSIS_CRON=0 */3 * * *` terug in `.env`
  - **Gemiste dagelijkse samenvatting:** is de app om 08:00 uit, dan komt die dag geen samenvatting (geen inhaalmoment)
  - Alleen **KOPEN OVERWEGEN** en pump & dump geven een melding; een omslag naar VERMIJDEN of WACHTEN niet (bewust: weinig ruis). Voor posities komen de meldingen in fase 10
  - **De bewaking kan zichzelf niet controleren.** Ligt de hele app plat, dan komt er geen Telegram-bericht: laat een externe ping (bv. UptimeRobot) `/health` bewaken (staat in de README)
  - Een taak die door de ronde-lock wordt overgeslagen schrijft geen hartslag; pas na 2× het interval + 10 min wordt dat een probleem (Radar elke 15 min: na 40 min)
  - Bronnen verschijnen pas in de bewaking nadat ze één keer zijn aangeroepen (bv. Reddit zonder sleutels staat er dus niet in). Een bron die lang niet meer wordt aangeroepen blijft "groen" met "laatst gelukt: x geleden"
  - Meldingen alleen bij jou (één chat-id), geen meldingsvoorkeuren per soort in de UI (alleen via `.env`/code); Web Push staat sinds fase 14
  - Systeem-pagina bekeken in de browser met nepdata (🟠 voor bron en Ollama, meldingenlijst, testknop uitgeschakeld zonder Telegram); 🔴-weergave alleen via tests

- **Fase 14 — wat niet geverifieerd is en beperkingen:**
  - **Pushmeldingen en installeren niet op een echte telefoon getest** (vraagt https op de server). Versleuteling en verzending zijn getest met het RFC-voorbeeld en een nep-pushdienst
  - Verlieslimiet: de beginwaarde van een periode wordt met de **laatste** EUR/USD-koers omgerekend, niet die van toen; munten zonder actuele koers tellen niet mee (worden genoemd)
  - Een pauze blijft tot het einde van de periode, ook na het verhogen van de grens (enkel een verwijderde, verkeerde transactie kan ze opheffen)
  - Nepgeld-rekening `auto` blijft ook tijdens een pauze de echte signalen volgen
  - `data/vapid.json` zit niet in de back-ups; na een herstel van de database moet elk toestel push opnieuw aanzetten
  - Offline werkt alleen het Dashboard met bewaarde gegevens
  - De automatische nepgeld-rekening is alleen met nepdata bekeken; pas na weken live draaien zegt ze iets

- **Fase 8 — wat niet gedaan is, afwijkingen en beperkingen:**
  - **Niet met echte data getest**: er zijn nog geen live signalen met kenmerken. Pas na ±1–3 weken live draaien (72 u-uitkomsten, 30 per segment na uitdunnen, plus een toetsset) kan de leer-job iets doen; tot dan "te weinig data" (bedoeld). Het gedrag op echte, ruisige cryptodata (hoe vaak overgenomen/afgewezen, hoeveel aanpassingen) is onbekend
  - **Drempels** (`buy: 35`, `minConfidence`) worden niet geleerd, alleen gewichten (opdracht: "gewichten"). De vraag uit fase 5 of `buy: 35` te streng is, staat dus nog open; de pagina "Wat is voorspellend?" helpt daarbij
  - **Methode:** rangcorrelatie + kleine stappen i.p.v. logistische regressie (opdracht noemde dat als voorbeeld). Reden: past bij "vermenigvuldiger ±10 %", robuust tegen uitschieters (meme coins), uitlegbaar als één getal per factor
  - De toets meet de samenhang tussen eindscore en rendement, niet de trefkans van het advies (daarvoor zijn er te weinig KOPEN OVERWEGEN). Het huidige model kan op een deel van de toetsdata al geleerd hebben (bevoordeelt het oude model = voorzichtig)
  - Signalen op hetzelfde moment zijn niet onafhankelijk; t-waarden zijn daardoor te optimistisch. Tegenwicht: uitdunnen, t ≥ 2, walk-forward en ±10 %
  - Opslag: ±0,7 kB extra per signaal (26 munten × 24 rondes ≈ 0,4 MB/dag ≈ 160 MB/jaar). Signalen worden nooit opgeschoond; later eventueel kenmerken van signalen > 1 jaar oud wissen
  - Een nieuwe agent groeit met max. 10 %/keer (0,2 → 1,0 duurt ±17 succesvolle runs met telkens 30 nieuwe metingen). Bewust traag
  - Radar-drempels (fase 12) en de hype-trailing stop (fase 13) leren mee via de nachtelijke job
  - "Leren" verandert de Trendline-score van een munt voor de signalen, maar de los berekende 1d-indicatoren op de muntpagina (`/api/coins`) gebruiken de standaardgewichten

- **Beveiliging — wat niet geverifieerd is en wat openblijft:**
  - Niet met een echte authenticator-app getest (wel met de RFC-voorbeelden); `cap_drop` niet in een draaiende container getest (eerste start op de server controleren)
  - `data/secret.key` beschermt tegen een gelekte back-up, niet tegen iemand die de hele datamap of de server in handen heeft. Bij verhuizen apart meenemen (of 2FA opnieuw instellen)
  - Geen QR-code (zou een extra dependency vragen): link `otpauth://` of sleutel overtypen
  - De downloadknop zelf is niet in de browser uitgevoerd (er is niets opgeslagen op de dev-pc); de link en de inhoud zijn wel gecontroleerd
  - Terugzetten van een oudere back-up zet ook wachtwoord en 2FA terug
  - Een gespreide aanval (≥ 10 adressen) kan de gebruikersnaam 15 min blokkeren
  - Geen melding bij een nieuwe login; wachtwoord wijzigen enkel via het script
  - De controle was een eigen code-nazicht, geen externe pentest; `ollama/ollama:latest` is niet op een versie vastgezet

- **Fase 10 — wat niet geverifieerd is, afwijkingen en beperkingen:**
  - **Eén onverklaarde crash** van de lokale testserver (Windows, Node 24, exitcode 3221226505, zonder uitvoer) rond de eerste invoer in de browser. Niet gereproduceerd in 10+ herhalingen (los script, kindproces, opnieuw in de browser). Op de server herstart Docker de app (`restart: unless-stopped`); let bij de eerste installatie in de logs op herstarts
  - **Niet met echte Telegram** getest (nep-`fetch`); de wisselkoers van een dag is één keer echt opgehaald bij Frankfurter
  - Bewaking draait elk kwartier op koersen van Radar: bij een snelle crash komt de melding vertraagd. Geen echte stop-order
  - Nieuwsherkenning = trefwoorden in Engelse koppen; kan missen of vals alarm geven. Voor BTC/ETH nooit 🔴 door nieuws alleen
  - De 🔴-regels (steun, invalidatie, trendbreuk, nieuws, pump & dump) zijn met nepdata getest, niet op echte marktbewegingen; drempels mogelijk bij te stellen
  - Toegevoegd t.o.v. de opdracht: verkopen registreren (nodig om posities te sluiten; fase 11 bouwt hierop voor dagboek en belastingexport). Alleen munten uit `coins.yaml`. Trailing stop komt in fase 13
  - Zonder Telegram geldt een melding als verwerkt; stel je het later in, dan komen oude statussen niet opnieuw

- **Fase 9 — wat niet geverifieerd is en wat opviel:**
  - Niet tegen een echte Ollama getest: of `gemma3:4b` de langere gegevens goed gebruikt, hoe lang een antwoord duurt (meer invoer = trager op CPU) en het extra RAM van `num_ctx` 8192 (binnen de limiet van 6 GB verwacht, niet gemeten)
  - Doorvraag-herkenning werkt op woorden; ongewone formuleringen krijgen mogelijk het overzicht in plaats van de vorige munt (noem dan de munt)
  - Komende events komen uit (Engelstalige) nieuwskoppen; datum alleen als die in de tekst staat
  - **Bestaand, niet aangepast:** de volumefactor van Trendline (en "Volume t.o.v. gemiddeld" op de muntpagina) rekent met de **lopende** candle, die vooral vroeg op de dag te laag uitvalt. Beter: de laatste gesloten candle gebruiken (verandert de score; eventueel apart aanpakken)

## Notities voor volgende sessie
- Trendline-scoring (gewichten in `FACTOR_WEIGHTS`, `TF_WEIGHTS` in `technical.js`) is een eerste inschatting, nog niet gebacktest; de leer-job (fase 8) stelt de factorgewichten bij via vermenigvuldigers (niet de constanten zelf).
- Leer-job handmatig: knop "Nu leren" op de pagina Geleerd (of `POST /api/learning/run`). RSI oversold/overbought telt bewust mild mee (max ±0,5) zodat de trend domineert.
- Starten lokaal: `DATA_DIR=<map> COOKIE_SECURE=false OLLAMA_URL=http://127.0.0.1:11434 node src/server.js`
- Backtest: `npm run backtest -- --coins BTC,ETH --days 730` (haalt publieke Binance-data op, geen sleutel).
- Tests gebruiken in-memory SQLite (`test/helpers.js` → `makeContext`).
- Express 5 + zod 4 + preact 11 + croner 11 + better-sqlite3 13.

---

## Belangrijke beslissingen (voorstel)

| Onderwerp | Keuze | Waarom |
|---|---|---|
| Runtime | Node.js 22 LTS, ES modules | Licht, één taal voor server + UI |
| Webserver | Express 5 | Eenvoudig, bekend, genoeg voor één gebruiker |
| Database | SQLite via `better-sqlite3`, WAL-modus, SQL-migraties in `src/db/migrations/` | Snel, synchroon, één bestand, werkt met Litestream |
| Frontend | Geen build-stap: vanilla ES modules + Preact/htm (gevendord, ~5 KB) | Geen bundler/npm-build nodig, kleine PWA, makkelijk te wijzigen |
| Grafieken | TradingView `lightweight-charts` (gevendord) | Gratis, licht |
| Indicatoren | Zelf geschreven (pure functies) + tests | `technicalindicators` is niet meer onderhouden; eigen code is controleerbaar |
| Tests | Ingebouwde `node:test` | Geen extra dependency |
| Planner | `croner` (ondersteunt tijdzone Europe/Brussels, geen deps) | Lichter en tijdzone-correct t.o.v. node-cron |
| Config (munten, accounts, scoring) | YAML in `config/` | Leesbaar, commentaar mogelijk, zelf aan te passen |
| `.env` | gevalideerd bij opstart (`zod`), app start niet met foute config | Fouten vroeg zien |
| Login | 1 gebruiker, `bcryptjs`-hash, sessie-cookie (httpOnly, secure, sameSite=strict), sessies in SQLite, rate limit op login | Simpel en veilig; geen native build nodig |
| CSRF | Synchronizer-token per sessie, header `X-CSRF-Token` | Werkt met fetch-API en formulieren |
| Headers | `helmet` met strikte CSP (geen externe scripts, alles self-hosted) | |
| Docker | `node:22-bookworm-slim` (prebuilt better-sqlite3), non-root user; compose met `app`, `ollama` (intern netwerk, géén poortpublicatie), `litestream` sidecar | |
| AI | Ollama, standaard klein model (3–4B) via `.env`; één globale AI-wachtrij (concurrency 1) | Zuinige modus |
| Beslissing | Altijd uit scoringsmodel in code; LLM schrijft alleen uitleg | Kwaliteit met klein model |

## Projectstructuur (voorstel)

```
nova_AiAgent/
├─ src/
│  ├─ server.js              # start: config → db (+ integriteitscheck/herstel) → app → scheduler
│  ├─ app.js                 # Express-app: helmet, sessies, csrf, routes, static
│  ├─ config/
│  │  ├─ env.js              # .env inlezen + valideren
│  │  └─ files.js            # config/*.yaml inlezen + valideren
│  ├─ db/
│  │  ├─ index.js            # verbinding, pragma's, migratie-runner
│  │  ├─ migrations/         # 001_init.sql, 002_….sql
│  │  └─ repos/              # één module per tabelgroep (signals.js, agents.js, …)
│  ├─ auth/                  # password.js, sessions.js, csrf.js, rateLimit.js, totp.js (later)
│  ├─ core/
│  │  ├─ nova.js             # orchestrator (Nova)
│  │  ├─ agentContract.js    # validatie van agent-definitie en -resultaat
│  │  ├─ agentLoader.js      # laadt automatisch alle src/agents/*.js (behalve _*.js)
│  │  ├─ aiQueue.js          # één AI-taak tegelijk, prioriteiten (chat > rapport)
│  │  ├─ scheduler.js        # croner-jobs
│  │  ├─ heartbeat.js        # "laatst gelukt" per taak/bron
│  │  └─ logger.js           # pino-achtige JSON-logger (licht)
│  ├─ agents/                # PLUG-INS: één bestand = één agent
│  │  ├─ _template.js        # sjabloon met uitleg
│  │  ├─ radar.js            # marktdata, nieuwe munten
│  │  ├─ trendline.js        # technische analyse
│  │  ├─ pulse.js            # nieuws & sentiment
│  │  └─ sentinel.js         # risico, scam-check, portfolio-bewaking
│  ├─ sources/               # één module per databron
│  │  ├─ http.js             # fetch + cache + rate limit + backoff bij 429
│  │  ├─ binance.js  coingecko.js  feargreed.js  rss.js  reddit.js
│  │  ├─ bluesky.js  telegram.js  cryptopanic.js  dexscreener.js
│  │  └─ goplus.js  geckoterminal.js  fx.js (EUR/USD)
│  ├─ analysis/              # pure functies: indicators/*.js, trend.js, levels.js, divergence.js
│  ├─ sentiment/             # lexicon.js, crypto-lexicon.json, tickers.js, noise.js, spikes.js, events.js
│  ├─ scoring/               # engine.js, advice.js, tradeLevels.js, confidence.js
│  ├─ llm/                   # ollama.js, prompts/, validateOutput.js, templates.js (fallback-tekst)
│  ├─ learning/              # nachtelijke leer-job, walk-forward, modelversies
│  ├─ portfolio/  paper/  alerts/  journal/  tax/  radar/  hype/
│  ├─ notify/                # telegram.js, webpush.js, dedup
│  ├─ backup/                # snapshot.js, restore.js, integrity.js
│  └─ routes/                # auth.js, api/*.js, health.js
├─ public/                   # PWA zonder build-stap
│  ├─ index.html  manifest.webmanifest  sw.js  icons/
│  ├─ css/  js/ (pages/, components/, api.js, router.js)
│  └─ vendor/                # preact+htm, lightweight-charts (vaste versies)
├─ config/
│  ├─ coins.yaml             # top ±15 + ±10 meme coins (aanpasbaar)
│  ├─ accounts.yaml          # belangrijke accounts / betrouwbare bronnen + gewichten
│  └─ scoring.yaml           # gewichten, drempels, risicofactoren
├─ scripts/                  # create-user.js, backtest.js, restore.js, bench-models.js, audit.sh
├─ test/                     # node:test
├─ docker/litestream.yml
├─ data/                     # (gitignored) nova.db, backups/
├─ Dockerfile  docker-compose.yml  .env.example  .gitignore  .dockerignore
├─ package.json  README.md  PROGRESS.md
```

## Agent-contract

```js
export default {
  name: 'trendline',           // uniek, kleine letters
  description: 'Technische analyse en grafieken',
  icon: '📈',
  schedule: '0 */3 * * *',     // cron (Europe/Brussels) of null = alleen binnen Nova-ronde
  dependsOn: ['radar'],        // moeten eerst klaar zijn
  usesAI: false,               // true → draait via de AI-wachtrij
  timeoutMs: 60_000,
  defaultWeight: 1.0,          // nieuwe agents: laag (bv. 0.2) tot er genoeg resultaten zijn
  async run(context) {
    // context = { coins, results: { radar: {...} }, config, db, log, signal (AbortSignal) }
    return {
      coins: {
        BTC: {
          score: 35,              // -100 … +100
          confidence: 0.6,        // 0 … 1
          pros: ['Koers boven EMA200 (1d)'],
          cons: ['RSI 1h = 74 (overbought)'],
          warnings: [],
          factors: { rsi_1d: 0.2, trend_1d: 0.8 }   // ruwe deelfactoren → voor de leer-job
        }
      },
      meta: { dataAgeSec: 120, missing: [] }
    };
  }
};
```

**Nova (orchestrator), per ronde:**
1. Laadt actieve agents (aan/uit + gewicht uit DB, standaard uit bestand).
2. Topologische sortering op `dependsOn`; agents op hetzelfde niveau parallel (behalve `usesAI` → wachtrij).
3. Elke agent met time-out + `try/catch`; fout = agent gemarkeerd als ontbrekend, afhankelijke agents krijgen `results.x = null` en beslissen zelf of ze nog kunnen draaien. Cyclus/onbekende dependency → agent uitgeschakeld met duidelijke fout.
4. Resultaten + duur + fouten → `agent_runs`, `agent_results`.
5. Scoring-engine combineert (gewogen, betrouwbaarheid meegerekend) → `signals`.
6. Rapport via AI-wachtrij (of template-fallback / cache).

## Database-schema (kern, uitgebreid per fase via migraties)

**Fase 0 (basis):**
- `users` (id, username, password_hash, totp_secret, created_at)
- `sessions` (sid, user_id, csrf_token, expires_at, data)
- `login_attempts` (ip, username, ts, ok)
- `settings` (key, value_json) — o.a. paper-modus aan, valuta
- `agent_settings` (name, enabled, weight, updated_at)
- `runs` (id, trigger, started_at, finished_at, status, missing_agents_json)
- `agent_runs` (id, run_id, agent, started_at, duration_ms, status, error)
- `agent_results` (run_id, agent, coin, score, confidence, pros_json, cons_json, warnings_json, factors_json)
- `heartbeats` (task, last_ok_at, last_error_at, last_error, fail_count)
- `schema_migrations` (version, applied_at)

**Later:**
- Fase 1: `coins`, `candles` (coin, tf, open_time PK), `market_snapshots`, `global_metrics` (BTC-dominantie, F&G, EUR/USD), `http_cache`, `source_status`
- Fase 3: `posts`, `mentions_daily`, `events`
- Fase 4: `signals`, `reports`
- Fase 5: `signal_outcomes`, `backtests`
- Fase 6: `chat_messages`
- Fase 7: `notifications` (dedup), `push_subscriptions`
- Fase 8: `model_versions` (gewichten, metrics, actief, uitleg NL), `learning_log`, `feedback`, kolom `signals.features_json`
- Fase 10 (gebouwd): `transactions` (koop/verkoop, munt van invoer + wisselkoers, kosten, notitie), `position_settings` (stop/doel), `position_status`, `position_status_log`
- Fase 11 (gebouwd): `scam_checks`, `watchlist`, `price_alerts`, `journal_reviews`, `weekly_reports`
- Fase 12–13 (gebouwd): `radar_tokens`, `radar_outcomes`, `tokens`, `token_samples`, `token_alerts`, `hype_announcements`, `hype_history`
- Beveiliging (gebouwd): extra kolommen op `users` voor TOTP, `recovery_codes`
- Fase 14: `paper_accounts`, `paper_trades`, `loss_limits`

## Faseplan (één commit per fase, werkende app na elke fase)

| Fase | Inhoud |
|---|---|
| **0 — Basis** | git init, package.json, `.env`-validatie, SQLite + migraties, Express + helmet + sessies + CSRF + login (rate limit) + `create-user`-script, agent-architectuur (loader, contract, Nova-orchestrator, AI-wachtrij-skelet, `_template.js`, 4 persona-stubs die "nog geen data" teruggeven), API voor agents (lijst, aan/uit, gewicht, laatste run), minimale UI (login, dashboard-skelet, Agents-pagina, disclaimer), `/health`, Dockerfile + compose (app, ollama intern, litestream), tests voor orchestrator/contract, README-basis |
| 1 — Data-laag | http-client met cache/backoff, Binance klines + CoinGecko-fallback, CoinGecko markt, F&G, EUR-koers, Radar-agent |
| 2 — Trendline | indicatoren + trend + steun/weerstand + divergenties + multi-timeframe, met tests |
| 3 — Pulse | RSS, Reddit, Bluesky, (Telegram, CryptoPanic optioneel), lexicon-sentiment, ruisfilter, mention-spikes, events |
| 4 — Sentinel + Nova | risico, scoringsmodel (`scoring.yaml`), advies/niveaus/invalidatie, Ollama-rapport met validatie + template-fallback + cache, tests scoring |
| 5 — Accuraatheid | uitkomsten 24u/72u/7d, Track record-pagina, backtest-script vs. kopen-en-houden |
| 6 — UI | dashboard, muntdetail met grafiek, agent-paneel, chat (data-injectie + tools), vision-upload |
| 7 — Automatisatie | volledige planning, Telegram-bot, dagelijkse samenvatting 08:00 |
| B — Back-ups | snapshots 04:00, retentie 7+4, integrity_check, auto-herstel, downloaden/terugzetten |
| 8 — Leren | nachtelijke leer-job, walk-forward, ±10%, min. 30 signalen, versies + rollback, "Wat heb ik geleerd", feedback |
| 9 — Uitleg | "Waarom?"-sectie, scenario's, ?-tooltips, doorvragen in chat |
| 10 — Portfolio | posities, bewakingsmodus 🟢🟠🔴, opties + voor/nadelen, meldingen |
| 11 — Extra's | scam-check, positiegrootte, watchlist/alarmen, dagboek, EUR, belastingexport, weekrapport |
| 12 — Nieuwe munten | radar-pijplijn met filters, beoordeling, meldingen, leren |
| 13 — Hype-modus | detectie, officieel contract, nauwe opvolging, verkoopsignalen |
| 14 — Bescherming | paper trading (standaard aan), verlieslimiet, hartslag-meldingen, PWA + Web Push + offline |

Opmerking: hartslag, `/health` en PWA-shell komen al in fase 0 als skelet; Litestream staat vanaf fase 0 in compose.

## Eerlijke beperkingen (vooraf bekend)
- **CoinGecko** gratis: met gratis "Demo"-key ±30 calls/min en een maandlimiet; "recent toegevoegde munten" is enkel in betalende plannen → nieuwe munten via DexScreener/GeckoTerminal.
- **Reddit**: nieuwe API-apps vereisen sinds kort mogelijk goedkeuring door Reddit; de app werkt zonder Reddit.
- **Telegram-kanalen lezen** (GramJS) vereist inloggen met je eigen telefoonnummer (eenmalig script, sessie in `.env`). Optioneel.
- **Klein model op CPU**: ±5–15 tokens/s → rapporten enkel voor munten waarvan de score wijzigde; tool-calling van kleine modellen is onbetrouwbaar, dus de chat haalt relevante data zelf op (ticker/intent-herkenning in code) en geeft die mee.
- **CPU/RAM van Ollama** op de Systeem-pagina: zonder Docker-socket (bewust, veiligheid) enkel via Ollama `/api/ps` + host-geheugen; geen exacte CPU% per container.
- **Hype-modus**: het officiële contractadres is niet altijd automatisch met zekerheid te bepalen → dan meldt de app "onzeker" en raadt niets aan.
