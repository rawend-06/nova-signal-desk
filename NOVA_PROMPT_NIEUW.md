# Opdracht: Nova Signal Desk bouwen — een slimme, gratis crypto-signaal-agent (nieuw project vanaf nul)

## Context
Dit is een **volledig nieuw project**. Er bestaat een oude versie van Nova Signal Desk, maar **gebruik die niet en baseer je er niet op**: begin met een lege map en een schone, goed doordachte structuur. Ik self-host de app op mijn eigen Linux-server met Docker (en Caddy als reverse proxy met HTTPS), en gebruik hem vooral vanaf mijn gsm.

De app werkt met 5 AI-personas, elk met een eigen taak, zichtbaar in de UI:
- **Nova** (hoofd): combineert alles en schrijft het eindrapport
- **Radar**: marktdata en nieuwe munten
- **Trendline**: technische analyse en grafieken
- **Pulse**: nieuws en sentiment
- **Sentinel**: risico, scam-checks en portfolio-bewaking

Standaard munten: de top ±15 op marktkapitalisatie + een tiental populaire meme coins, aanpasbaar in een config-bestand.

**Doel:** een agent die marktdata, grafieken/technische analyse, nieuws en sociaal sentiment combineert en per munt zegt: **KOPEN OVERWEGEN / WACHTEN / VERMIJDEN**, met uitleg. Ik beslis zelf. De app koppelt **nooit** aan een wallet of exchange-account en plaatst **nooit** orders.

## Agent-architectuur (hoofdagent + onderagenten, uitbreidbaar)
- **Nova is de hoofdagent (orchestrator).** Elke cyclus: Nova start de ronde, roept de onderagenten aan in de juiste volgorde (of parallel als dat licht genoeg is), verzamelt hun resultaten, berekent de score en laat daarna het rapport schrijven.
- **Elke onderagent volgt hetzelfde vaste contract** (bv. een klasse of object met):
  - `name`, `description`, `icon`
  - `schedule`: hoe vaak hij draait
  - `dependsOn`: welke agents eerst klaar moeten zijn (bv. Trendline heeft de data van Radar nodig)
  - `usesAI`: true/false (bepaalt of hij in de AI-wachtrij moet)
  - `run(context)`: krijgt de data van de vorige agents en geeft een gestandaardiseerd resultaat terug: per munt een deelscore (-100 tot +100), betrouwbaarheid, redenen voor/tegen en eventuele waarschuwingen
- **Agents als plug-ins:** elke agent staat in een eigen bestand in een map `agents/`. Nova laadt automatisch elke agent die daarin staat. Een nieuwe agent toevoegen = één bestand toevoegen in die map, zonder de rest van de code aan te passen.
- **Agent-sjabloon:** voeg een `agents/_template.js` toe met uitleg in commentaar, zodat ik zelf makkelijk een nieuwe agent kan maken (bv. een agent die on-chain data of een nieuwe nieuwsbron leest).
- **Beheer in de UI:** een "Agents"-pagina waar ik elke agent kan aan- en uitzetten, zijn gewicht in de eindscore kan aanpassen, en zie wanneer hij laatst draaide, hoe lang het duurde en of er fouten waren.
- **Nieuwe agents leren mee:** de leer-job (fase 8) beoordeelt ook automatisch hoe voorspellend de deelscore van een nieuwe agent is, en past zijn gewicht aan. Een nieuwe agent start met een laag gewicht tot er genoeg resultaten zijn.
- **Eén kapotte agent mag de rest niet blokkeren:** bij een fout of time-out gaat Nova verder met de andere agents en toont ze dat er een agent ontbrak.
- Een **README-sectie "Zelf een agent maken"** met een stap-voor-stap voorbeeld.

## Harde voorwaarden
1. **Alles 100% gratis.** Geen betalende API's, geen betalende AI. Gebruik Ollama lokaal voor alle AI-taken. Als een bron een gratis API-key nodig heeft, maak die optioneel via `.env` en laat de app werken zonder.
2. **Geen scraping van X/Twitter** of andere sites die dat verbieden. Alleen officiële, gratis API's en RSS.
3. **Geen wallet, geen trading, geen exchange-keys.** Alleen signalen.
4. **Eerlijk en accuraat.** Nooit zekerheid claimen. Elk signaal krijgt een betrouwbaarheidsscore, redenen en een "dit maakt het signaal ongeldig"-niveau. Als data ontbreekt of verouderd is: dat tonen, niet gokken.
5. Schone, modulaire code: elke databron, elke persona en elke functie in een eigen module, zodat ik later makkelijk iets kan toevoegen of vervangen.

## Werkwijze
0. **Houd `PROGRESS.md` bij** met wat af is, wat nog moet en belangrijke beslissingen. Ik werk in meerdere sessies; in een nieuwe sessie lees je eerst dat bestand in plaats van alles opnieuw te verkennen.
1. Stel eerst de **projectstructuur** voor (mappen, modules, database-schema) en een **plan in fasen**. Wacht op mijn akkoord voordat je begint te bouwen.
2. Begin met een minimale werkende basis (server, login, database, Docker) en bouw daarop verder.
3. Werk fase per fase, met een werkende app na elke fase en een git-commit per fase.
4. Schrijf tests voor de indicator-berekeningen en de scoring-logica.

## Fase 1 — Data-laag
- **Koersen & candles:** Binance public API (`/api/v3/klines`, geen key nodig) voor 1h, 4h en 1d candles. Fallback naar CoinGecko OHLC als Binance faalt of een munt niet heeft.
- **Marktdata:** CoinGecko (marktkapitalisatie, volume, 24h/7d verandering, BTC-dominantie).
- **Fear & Greed:** alternative.me API.
- **Caching + rate limiting** voor alle bronnen (respecteer de gratis limieten, gebruik backoff bij 429-fouten).
- **Opslag:** SQLite (bv. `better-sqlite3`) voor candles, posts, signalen en resultaten.

## Fase 2 — Technische analyse (persona: Trendline)
Gebruik de npm-package `technicalindicators` of schrijf de formules zelf (met tests). Per munt en per timeframe (1h/4h/1d):
- RSI(14), MACD(12,26,9), EMA 20/50/200, Bollinger Bands, ATR, volumeverandering t.o.v. gemiddelde
- Trendbepaling (boven/onder EMA200, hogere toppen/bodems)
- Automatische **steun- en weerstandsniveaus** (swing highs/lows, clustering)
- Divergenties (RSI/prijs) detecteren
- Multi-timeframe-overeenstemming als extra factor

## Fase 3 — Nieuws & sentiment (persona: Pulse)
Bronnen (allemaal gratis):
- **Reddit:** officiële API met gratis script-app (OAuth via `.env`), subreddits r/CryptoCurrency, r/CryptoMarkets, r/Bitcoin, r/ethtrader, r/solana, r/SatoshiStreetBets (meme coins).
- **Bluesky:** officiële AT Protocol API (`@atproto/api`), inloggen met een gratis app-wachtwoord. Zoeken op muntnamen/tickers + een configureerbare lijst "belangrijke accounts".
- **Telegram:** publieke crypto-nieuwskanalen lezen via de officiële API (`telegram`/GramJS, gratis `api_id` uit `.env`). Optioneel.
- **RSS-nieuws:** CoinDesk, Cointelegraph, Decrypt, The Block (via `rss-parser`).
- **CryptoPanic:** optioneel, alleen als er een gratis key in `.env` staat.

Verwerking:
- Per post: welke munt(en) worden besproken (ticker-herkenning, ook `$TICKER`), sentiment (positief/negatief/neutraal + sterkte) via Ollama. Fallback naar een simpele lexicon-methode als Ollama niet draait.
- **Gewichten:** belangrijke accounts en betrouwbare nieuwsbronnen wegen zwaarder dan anonieme posts.
- **Ruisfilter:** bot/spam-detectie (dubbele teksten, nieuwe accounts, alleen links), en een **pump & dump-waarschuwing** bij plotse hype zonder volume of nieuws.
- **Mention-spikes:** vergelijk het aantal vermeldingen met het gemiddelde van de voorbije dagen.
- **Events-kalender:** token-unlocks, grote conferenties, belangrijke macro-data (CPI, Fed) vanuit nieuws/RSS, getoond per munt.

## Fase 4 — Risico (persona: Sentinel) & signaal-engine (persona: Nova)
- Risicofactoren: volatiliteit (ATR), lage liquiditeit/marktkapitalisatie, meme-coin-status, BTC-trend, Fear & Greed-extremen, komende unlocks, macro-events.
- **Scoringsmodel** (transparant en configureerbaar in één config-bestand): combineer technische score, sentiment-score, marktcontext en risico tot één score van -100 tot +100.
- Output per munt:
  - Advies: KOPEN OVERWEGEN / WACHTEN / VERMIJDEN
  - Betrouwbaarheid (laag/middel/hoog + percentage)
  - Top 3 redenen voor en top 3 redenen tegen
  - Interessante instapzone, voorgestelde stop-loss (op basis van ATR/steun) en mogelijke doelen
  - Invalidatieniveau: "dit signaal vervalt als de koers onder X sluit"
  - Tijdshorizon (bv. 1–7 dagen)
- Nova schrijft met Ollama een kort rapport in het **Nederlands** dat alles samenvat, gebaseerd op de berekende cijfers (laat de LLM geen cijfers verzinnen: geef alle data mee in de prompt en laat hem alleen interpreteren).

## Fase 5 — Accuraatheid meten
- Elk gegeven signaal opslaan met tijdstip en koers.
- Automatisch na 24u, 72u en 7 dagen controleren wat de koers deed.
- Een **"Track record"-pagina:** trefkans per adviestype, per munt en per betrouwbaarheidsniveau.
- **Backtest-script:** het scoringsmodel loslaten op historische candles (zonder sentiment, want dat is niet historisch beschikbaar) en de resultaten tonen, inclusief vergelijking met gewoon "kopen en houden".
- Gebruik die resultaten om de gewichten in de config bij te stellen. Toon eerlijk als het model niet beter doet dan toeval.

## Fase 6 — UI (mobielvriendelijk)
- **Dashboard:** overzichtstabel met alle munten, advies, score, betrouwbaarheid, 24h-verandering, sentiment-pijl. Sorteren en filteren (alleen meme coins, alleen KOPEN OVERWEGEN, enz.).
- **Muntdetailpagina:** interactieve grafiek met TradingView `lightweight-charts` (gratis), met EMA's, steun/weerstand en signaalmarkeringen. Daaronder de indicatoren, sentiment-feed met bronnen en het Nova-rapport.
- **Agent-paneel:** toon wat elke persona aan het doen is en wat hij concludeert.
- **Chat met Nova** via Ollama: de chat moet de actuele data kunnen opvragen (tool/functie-aanroepen naar de eigen API) zodat antwoorden over echte, recente cijfers gaan. Ik kan ook een foto van een grafiek uploaden om te laten analyseren (vision-model).
- Duidelijke melding op elke pagina: "Geen financieel advies. Jij beslist."
- Toon bij elke databron wanneer ze laatst is bijgewerkt.

## Fase 7 — Automatisatie & meldingen
- Achtergrondjob (bv. `node-cron`): koersen elke 15 min, sentiment elke 30 min, volledige analyse elk uur.
- **Optionele Telegram-bot** (gratis via BotFather, token in `.env`) die me een bericht stuurt bij een nieuw sterk signaal of een pump & dump-waarschuwing, plus een dagelijkse samenvatting om 8u (tijdzone Europe/Brussels).

## Fase 8 — Zelflerend systeem
De agent moet leren uit zijn eigen resultaten (fase 5), maar wel veilig en controleerbaar:
- **Elke nacht (bv. 03:00, Europe/Brussels)** een lichte leer-job: vergelijk alle signalen van de voorbije periode met wat de koers daarna echt deed.
- Bepaal per factor (RSI, trend, MACD, sentiment, mention-spikes, Fear & Greed, enz.) **hoe voorspellend die echt was**, per munttype (grote munten vs. meme coins) en per marktfase (stijgend/dalend/zijwaarts).
- Pas de gewichten van het scoringsmodel aan op basis daarvan. Gebruik een simpele, lichte methode (bv. logistische regressie of gewogen gemiddelden in pure JS, geen zware ML-libraries).
- **Veiligheidsregels tegen overfitting:**
  - Pas pas aan na een minimum aantal signalen (bv. 30 per categorie).
  - Maximaal een kleine wijziging per keer (bv. ±10% per gewicht).
  - Test het nieuwe model eerst op data die het niet gezien heeft (walk-forward). Alleen overnemen als het daar beter scoort dan het oude.
  - Bewaar elke modelversie, zodat ik kan terugkeren (rollback-knop).
- Een **"Wat heb ik geleerd"-pagina** met in gewone taal wat er veranderd is en waarom, bv. "Sentiment van Reddit bleek voor meme coins weinig voorspellend, dus het weegt nu minder."
- Het systeem leert ook van **mijn feedback**: een duimpje omhoog/omlaag bij elk signaal, met optioneel een korte opmerking. Dat telt mee als extra informatie, maar weegt minder dan de echte koersresultaten.

## Fase 9 — Uitgebreide uitleg (niet alleen kopen/verkopen)
Bij elke munt een duidelijke **"Waarom?"-sectie** in eenvoudig Nederlands, ook begrijpelijk voor iemand die geen expert is:
- **Wat er nu gebeurt:** trend, momentum, volume en sentiment, elk in 1–2 zinnen, met de echte cijfers.
- **Waarom het zou kunnen stijgen** (bullish factoren) en **waarom het zou kunnen dalen** (bearish factoren), allebei, ook als het advies duidelijk één kant op gaat.
- **Scenario's:** wat gebeurt er als de koers boven weerstand X breekt, en wat als hij onder steun Y zakt? Met concrete niveaus.
- **Waar je op moet letten:** komende events (unlocks, Fed, conferenties) en welke signalen het beeld zouden veranderen.
- **Uitleg van de indicatoren:** een klein "?"-icoontje bij elke term (RSI, MACD, EMA, enz.) dat in één zin uitlegt wat het betekent.
- **Hoe zeker het model is** en waarom: hoeveel factoren wijzen dezelfde kant op, en hoe goed dit type signaal het in het verleden deed (uit de track record).
- In de chat moet ik kunnen doorvragen, bv. "Waarom denk je dat SOL zal stijgen?" of "Leg die RSI eens uit", en dan krijg ik een antwoord op basis van de echte, actuele data.

## Fase 10 — Mijn portfolio (handmatig, geen wallet)
- Een **"Mijn crypto"-pagina** waar ik zelf mijn posities invoer: munt, aantal, aankoopprijs, aankoopdatum (meerdere aankopen per munt mogelijk). Ook via de chat, bv. "Ik heb 0,5 SOL gekocht aan 180 dollar."
- Alleen lokaal opslaan in SQLite. **Geen wallet- of exchange-koppeling.**
- Per positie: huidige waarde, winst/verlies (in € en %), gemiddelde aankoopprijs, en het huidige signaal voor die munt.
- **Bewakingsmodus** voor munten die ik bezit, met een eigen status per positie:
  - 🟢 **Gezond:** trend en signalen zijn oké.
  - 🟠 **Opletten:** bv. momentum zwakt af, sentiment slaat om, belangrijke steun komt dichtbij, of een negatief event staat gepland.
  - 🔴 **Echt slecht:** bv. koers sluit onder een belangrijk steunniveau of het invalidatieniveau, trend breekt (onder EMA200 op 1d), sterk negatief nieuws (hack, delisting, rechtszaak), of een pump & dump zakt in.
- Bij elke statuswijziging: **uitleg waarom**, wat de opties zijn (houden, deels winst nemen, stop-loss verstrakken, verkopen overwegen) en de voor- en nadelen van elke optie. De keuze blijft altijd bij mij.
- **Telegram-melding** meteen bij 🔴 en bij een wissel naar 🟠, en mijn portfolio in de dagelijkse samenvatting van 8u.
- Optioneel: ik kan per positie zelf een stop-loss- of doelprijs instellen, en dan krijg ik een melding als die bereikt wordt.

## Fase 11 — Extra functies
1. **Scam-check voor meme coins en nieuwe tokens:** via gratis API's (DexScreener, GoPlus Security, GeckoTerminal) controleren:
   - honeypot (kan je wel verkopen?), koop-/verkooptaks
   - liquiditeit vergrendeld of verbrand?
   - concentratie: hoeveel % in handen van de top 10 wallets
   - kan de eigenaar nog tokens bijmaken (mint) of handel blokkeren?
   - leeftijd van het token en het liquiditeitspaar
   Resultaat als risicoscore met uitleg per punt. Toon dit ook in de chat als ik naar een munt vraag.
2. **Positiegrootte-calculator:** ik geef mijn budget en hoeveel % ik maximaal wil riskeren per trade. De agent berekent hoeveel ik maximaal in een munt steek, op basis van de afstand tot de stop-loss en het risico van de munt. Waarschuw als mijn portfolio te veel in één munt of te veel in meme coins zit.
3. **Watchlist met prijsalarmen:** munten volgen die ik niet heb, met eigen alarmen (boven/onder een prijs, % verandering, signaalwissel). Melding via Telegram. Ook instelbaar via de chat ("Stuur me een bericht als ETH onder 2200 zakt").
4. **Trading-dagboek:** bij elke aankoop of verkoop kan ik noteren waarom. Na 7 en 30 dagen evalueert de agent mijn beslissing: wat ging goed of fout, en welk patroon zie je in mijn keuzes (bv. "je koopt vaak na een grote stijging").
5. **Alles in euro:** alle bedragen in EUR met de echte wisselkoers (gratis bron, bv. CoinGecko EUR-prijzen of ECB-koersen), met optie om USD te tonen.
6. **Belastingoverzicht:** export (CSV en PDF) van alle aankopen en verkopen met datum, aantal, prijs in EUR en gerealiseerde winst/verlies per jaar. Met een duidelijke melding dat dit een hulpmiddel is en geen fiscaal advies.
7. **Wekelijks rapport (zondag 19u):** markt van de week, prestatie van mijn portfolio, hoe juist de signalen waren, wat de agent die week geleerd heeft, en wat er volgende week aankomt (events, unlocks, Fed, CPI). Via Telegram en als pagina in de app.

## Fase 12 — Radar voor nieuwe munten
De agent moet zelf ontdekken wanneer er nieuwe munten verschijnen en die beoordelen:
- **Bronnen (gratis):** DexScreener (nieuwe tokens/paren), GeckoTerminal (nieuwe pools), CoinGecko (recent toegevoegde munten, als dat in de gratis versie beschikbaar is) en aankondigingen van nieuwe listings op grote exchanges via RSS/nieuws.
- **Eerst grof filteren (licht voor de server):** alleen tokens die na een bepaalde tijd (bv. 24u) nog een minimum aan liquiditeit, volume en aantal holders hebben. Al die drempels instelbaar in de config. De rest wordt genegeerd.
- **Dan grondig controleren:** de volledige scam-check (fase 11), sentiment en vermeldingen op Reddit/Bluesky/nieuws, team/website/socials aanwezig, en of grote exchanges het noteren.
- **Beoordeling:** 🔴 Waarschijnlijk oplichting / ⚠️ Hoog risico / 🟡 Interessant om te volgen. Zeg **nooit** dat een nieuwe munt "veilig" of "zeker goed" is. Leg altijd uit waarom, wat de grootste risico's zijn, en geef standaard het advies dat de meeste nieuwe tokens binnen korte tijd het grootste deel van hun waarde verliezen.
- **Melding:** stuur me via Telegram alleen de munten die 🟡 halen (max. een paar per dag, instelbaar), met de uitleg. Een "Nieuwe munten"-pagina toont alles wat de radar gezien heeft, met de reden waarom iets werd afgekeurd.
- Munten van de radar kan ik met één klik op mijn watchlist zetten.
- De radar draait om de 30–60 minuten en telt mee in de wachtrij van de zuinige modus.
- Ook de radar leert: houd bij hoe de 🟡-munten het na 1, 7 en 30 dagen deden, en gebruik dat in de leer-job (fase 8) om de drempels bij te stellen.

## Fase 13 — Hype-modus (aangekondigde lanceringen)
Voor situaties zoals de TRUMP-munt: een bekende persoon, merk of project kondigt een eigen token aan, en de koers kan eerst extreem stijgen en daarna hard crashen.
- **Detectie:** scan nieuws (RSS), Reddit, Bluesky en Telegram op aankondigingen van nieuwe tokens door bekende personen, bedrijven of grote projecten (woorden als "launch", "token", "official coin", "airdrop" + bekende namen). Combineer met een plotse stijging in vermeldingen.
- **Officieel contract checken:** haal het contractadres **alleen** uit de officiële bron (officiële website of geverifieerd account in de aankondiging). Markeer alle andere tokens met dezelfde naam of ticker duidelijk als **mogelijke nep-versie**. Als het officiële adres niet met zekerheid te bepalen is: dat zeggen en niets aanraden.
- **Direct melden** via Telegram: wat er gelanceerd wordt, het officiële contract, de scam-check (vooral: hoeveel % in handen van de makers, unlock-schema) en de grootste risico's. Zeg eerlijk dat vroege winst vaak door bots in de eerste minuten gepakt wordt en dat instappen na een grote stijging zeer riskant is.
- **Van dichtbij volgen:** alleen voor tokens in hype-modus (maximaal enkele tegelijk) de koers elke 2–5 minuten ophalen. Dat is één lichte API-call per token, geen AI, zodat de server niet belast wordt. De volledige analyse blijft in het normale schema.
- **Verkoopsignalen (belangrijkste deel):** als ik de munt in mijn portfolio heb of op de watchlist zet, stuur dan een alarm bij tekenen dat de hype keert:
  - koers zakt onder een **trailing stop** (instelbaar, bv. 15–25% onder de hoogste koers sinds mijn aankoop)
  - volume zakt sterk terwijl de koers niet meer stijgt
  - grote wallets of de makers verkopen of verplaatsen tokens naar exchanges (via gratis on-chain data, bv. DexScreener-transacties of een gratis block explorer API, als beschikbaar)
  - vermeldingen en sentiment dalen na de piek
  - een unlock van makers-tokens komt eraan
  Elk alarm met uitleg en opties (alles verkopen, deels winst nemen, stop verstrakken). Ik beslis.
- **Automatisch uit hype-modus** na een instelbare periode (bv. 14 dagen) of als ik de munt niet meer heb of volg. Daarna gewoon in het normale schema.
- De leer-job (fase 8) houdt bij hoe hype-lanceringen verliepen (piek na hoeveel tijd, hoe diep de daling) om de trailing stop en de waarschuwingen te verbeteren.

## Back-ups
Ik wil nooit mijn portfolio, dagboek of leergeschiedenis kwijtraken:
- **Doorlopende kopie:** gebruik Litestream (gratis) om de SQLite-database continu te repliceren naar een tweede locatie, bij voorkeur een andere schijf of map buiten de app-container (instelbaar pad in `.env`).
- **Dagelijkse snapshots** (bv. 04:00) via de SQLite backup-API, niet door het bestand gewoon te kopiëren terwijl het in gebruik is. Bewaar 7 dagelijkse en 4 wekelijkse back-ups, oudere automatisch verwijderen.
- Na elke back-up een **integriteitscontrole** (`PRAGMA integrity_check`). Telegram-melding als een back-up mislukt.
- **Automatisch herstel:** als de hoofddatabase bij het opstarten corrupt blijkt, start de app vanaf de nieuwste geldige back-up en stuurt me een melding.
- Een **herstel-script** en een knop op de Systeem-pagina om een back-up te downloaden of terug te zetten.
- Leg in de README uit hoe ik de back-ups ook naar een tweede apparaat kan kopiëren (bv. een externe schijf of mijn pc), want een back-up op dezelfde schijf beschermt niet tegen een kapotte schijf.

## Fase 14 — Veilig starten & bescherming
1. **Nepgeld-modus (paper trading):** een virtueel portfolio met een instelbaar startbedrag (bv. € 1000) dat automatisch de signalen volgt: koopt bij KOPEN OVERWEGEN, verkoopt bij invalidatie, stop-loss of VERMIJDEN, met realistische kosten (instelbare fee + slippage). Toon het resultaat naast "gewoon BTC kopen en houden". Standaard staat de app de eerste weken in deze modus, met een duidelijke melding dat ik pas met echt geld moet beginnen als het nepgeld-portfolio over een langere periode goed scoort. Ik kan ook handmatig nep-trades doen om te oefenen.
2. **Persoonlijke verlieslimiet:** ik stel een maximaal verlies per week en per maand in (in € of %). Wordt die grens bereikt in mijn echte portfolio, dan:
   - toont de app een duidelijke "pauze"-melding en geeft hij geen koopsignalen meer tot de volgende periode
   - blijven bewakings- en verkoopsignalen wel gewoon werken
   - krijg ik een rustige uitleg, geen paniekbericht
   Ook een waarschuwing als ik veel trades kort na elkaar invoer (mogelijk emotioneel handelen).
3. **Hartslag-bewaking:** elke achtergrondtaak schrijft een "laatst gelukt"-tijdstip weg. Als een taak niet op tijd gelopen heeft, een databron al langer dan een instelbare tijd faalt, Ollama niet reageert of de schijf bijna vol is: Telegram-melding (maximaal één keer per probleem, plus een melding als het opgelost is). Toon de status van alle taken en bronnen met 🟢/🟠/🔴 op de Systeem-pagina. Voeg ook een `/health`-endpoint toe.
4. **PWA:** maak de app installeerbaar op mijn gsm (manifest, service worker, icoon), met werkende pushmeldingen (Web Push met VAPID-keys, gratis) als alternatief voor Telegram. Het dashboard moet ook offline de laatst geladen data tonen, met de tijd van de laatste update.

## Beveiliging
Omdat de app mijn portfolio bevat: bouw een **login** in (gebruikersnaam + wachtwoord met bcrypt-hash, sessie-cookie, rate limiting op het inloggen). Niemand anders mag mijn data zien, ook niet als de site via mijn domein bereikbaar is.
- **Ollama mag NOOIT van buitenaf bereikbaar zijn.** Geen poort 11434 publiceren in `docker-compose.yml`; alleen bereikbaar via het interne Docker-netwerk voor de app. Controleer dit ook in de README.
- Alleen de app-poort is bereikbaar, achter mijn bestaande Caddy (HTTPS).
- `.env`, de database en de back-ups staan in `.gitignore`. Er mogen nooit keys of wachtwoorden in de code of in git terechtkomen.
- Veilige HTTP-headers (bv. `helmet`), validatie van alle invoer (ook van de chat), en CSRF-bescherming op formulieren.
- Optioneel: tweestapsverificatie (TOTP, werkt met een gratis authenticator-app).
- Script of instructie om dependencies regelmatig te controleren (`npm audit`).

## Zuinige modus (belangrijk!)
Mijn server heeft **16 GB RAM, geen aparte GPU** (alleen geïntegreerde graphics, dus Ollama draait op CPU) en host ook andere sites. De app mag de server **niet overbelasten**:
- Gebruik standaard een **klein tekstmodel (3–4B parameters)**. Maak het model instelbaar in `.env`.
- **Sentiment van posts NIET via Ollama**, maar met een lexicon-methode (bv. een crypto-aangepaste lexicon). Ollama alleen voor het eindrapport van Nova en de chat. Optioneel: alleen de belangrijkste posts (van belangrijke accounts) via Ollama, met een instelbaar maximum per run.
- Vision-model alleen laden wanneer ik een grafiekfoto upload.
- Schema: koersen elke 15 min, sentiment elke 30–60 min, volledige AI-analyse **elke 3 uur** (instelbaar), plus een knop "Nu vernieuwen".
- Nooit twee AI-taken tegelijk: gebruik een wachtrij (één taak tegelijk).
- In `docker-compose.yml` voor Ollama: `mem_limit: 6g`, `cpus: 3` en de omgevingsvariabelen `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE=5m`. Geef ook de app-container redelijke limieten.
- Toon op een "Systeem"-pagina het CPU- en RAM-gebruik van de app en Ollama, en hoe lang de laatste analyse duurde.

### Kwaliteit met een klein model
- **De beslissing (KOPEN OVERWEGEN / WACHTEN / VERMIJDEN) komt altijd uit het scoringsmodel in code**, nooit uit de LLM. De LLM schrijft alleen de uitleg.
- Geef de LLM compacte, gestructureerde data (JSON met de berekende cijfers) en vraag een vast formaat terug. Controleer het antwoord: als het cijfers bevat die niet in de input stonden of het formaat fout is, probeer één keer opnieuw en val anders terug op een automatisch gegenereerde tekst uit een template.
- Lage temperatuur (bv. 0.2) voor rapporten, zodat de uitleg consequent is.
- Cache rapporten: als de score van een munt sinds de vorige run nauwelijks veranderde, hergebruik dan het oude rapport in plaats van de LLM opnieuw te laten werken.
- Test na installatie 2–3 kleine modellen (3–4B) op snelheid en kwaliteit van de Nederlandse uitleg, en zet het beste als standaard.

## Technisch
- Node.js + Express (of stel een beter alternatief voor met uitleg, maar hou het licht en eenvoudig).
- Alle instellingen en keys in `.env`, met een `.env.example`.
- Lijst met munten en "belangrijke accounts" in een apart config-bestand dat ik zelf kan aanpassen.
- Goede foutafhandeling en logging: als één bron faalt, werkt de rest gewoon verder.
- `Dockerfile` + `docker-compose.yml` (met Ollama als aparte service) zodat ik het ook in Docker op mijn server kan draaien. Docker is de hoofdmanier om te draaien; pm2 als alternatief is optioneel.
- Schrijf een README: installatie, welke gratis accounts/keys ik moet aanmaken (stap voor stap), hoe ik het start, en welk Ollama-model je aanraadt voor tekst en voor vision.

## Als je klaar bent
Geef me een korte samenvatting per fase: wat werkt, wat ik nog moet instellen (keys, accounts), en wat de beperkingen zijn.
