# Nova Signal Desk

Self-hosted crypto-signaal-agent met 5 AI-personas. Combineert marktdata, technische analyse,
nieuws en sentiment tot **KOPEN OVERWEGEN / WACHTEN / VERMIJDEN** per munt, met uitleg.

> ⚠️ **Geen financieel advies. Jij beslist.** De app koppelt nooit aan een wallet of exchange
> en plaatst nooit orders. Alles is 100% gratis (lokale AI via Ollama, gratis API's).

| Persona | Rol |
|---|---|
| 🌟 **Nova** | Hoofdagent (orchestrator): roept de anderen aan, combineert, schrijft het rapport |
| 📡 **Radar** | Marktdata en nieuwe munten |
| 📈 **Trendline** | Technische analyse en grafieken |
| 📰 **Pulse** | Nieuws en sentiment |
| 🛡️ **Sentinel** | Risico, scam-checks en portfolio-bewaking |

**Status:** fase 0 t/m 10, fase 14 (nepgeld-modus, verlieslimiet, installeerbare app met pushmeldingen), fase B (back-ups), de hartslag-bewaking en de beveiliging (met tweestapsverificatie) zijn klaar; zie [PROGRESS.md](PROGRESS.md) voor het plan.

---

## Installatie op je server (Docker)

Vereisten: Linux-server met Docker + Docker Compose, en Caddy als reverse proxy.

```bash
git clone <jouw-repo> nova-signal-desk
cd nova-signal-desk
cp .env.example .env
nano .env                         # pas aan waar nodig
chmod 600 .env                    # alleen jij mag de sleutels lezen
mkdir -p data backups/litestream backups/snapshots
sudo chown -R 1000:1000 data backups/snapshots   # de app draait als gebruiker "node" (uid 1000)
docker compose up -d --build
```

### Gebruiker aanmaken

```bash
docker compose run --rm -it app node scripts/create-user.js jouwnaam
```

Het wachtwoord wordt onzichtbaar gevraagd (min. 12 tekens). Hetzelfde commando met een
bestaande naam zet een nieuw wachtwoord en logt alle sessies uit.

### Ollama-model downloaden

```bash
docker compose exec ollama ollama pull gemma3:4b
```

`gemma3:4b` (±3,3 GB) is het voorlopige standaardmodel voor tekst én vision (het kan
grafiekfoto's lezen). **Nog niet gebenchmarkt**: test na installatie gerust ook bv. `qwen2.5:3b` of
`llama3.2:3b` en kijk op het Dashboard bij "Rapport van Nova" hoe vaak de uitleg als *geschreven door Nova (AI)*
of als *automatische tekst* (afgekeurd/fout) verschijnt. Draait Ollama niet, dan werkt alles gewoon met automatische
teksten.

### Caddy

Caddy op de host (de app luistert alleen op `127.0.0.1:3000`):

```caddy
nova.jouwdomein.be {
    reverse_proxy 127.0.0.1:3000
}
```

Zet in `.env`: `COOKIE_SECURE=true`, `TRUST_PROXY=1` en eventueel
`PUBLIC_ORIGIN=https://nova.jouwdomein.be`.

> Draait Caddy zelf in Docker? Hang de Caddy-container aan het netwerk `nova_nova`
> en gebruik `reverse_proxy nova-app:3000`. Haal dan de `ports:` weg bij `app`.

### Controleren

```bash
curl -s https://nova.jouwdomein.be/health        # {"status":"ok",...}
docker compose ps
docker compose logs -f app
```

---

## Beveiliging

- **Login** met bcrypt-hash (wachtwoord 12–72 tekens), httpOnly/Secure/SameSite=Strict-sessiecookie (in SQLite alleen
  als hash). Uitgelogd na 7 dagen zonder gebruik (`SESSION_TTL_HOURS`) en na 30 dagen sowieso (`SESSION_MAX_DAYS`).
- **Rate limiting** op mislukte pogingen per 15 minuten: 5 per adres + naam, 20 per adres, 50 per naam over alle adressen
  samen. Ook gelijktijdige pogingen tellen. Een vreemde kan jou zo niet met enkele foute pogingen buitensluiten.
- **Tweestapsverificatie** (aanbevolen, zie hieronder).
- **Back-up downloaden of terugzetten** vraagt opnieuw je wachtwoord (en de 2FA-code); de downloadlink werkt één keer.
- **CSRF-token** op elke wijziging + controle van de `Origin`-header.
- **Helmet** met strikte Content-Security-Policy (geen externe scripts), HSTS achter HTTPS.
- Alle invoer gevalideerd met `zod`; JSON max. 100 KB (alleen ingelogd: 6 MB voor een grafiekfoto in de chat).
- Tekst uit nieuws en sociale media gaat nooit naar het taalmodel.
- Container draait als niet-root, met read-only bestandssysteem en zonder extra Linux-rechten.

### Tweestapsverificatie instellen

1. Installeer een gratis authenticator-app op je gsm (bv. Aegis, 2FAS of Google Authenticator).
2. In de app: **Systeem → Beveiliging → Tweestapsverificatie instellen**, vul je wachtwoord in.
3. Op je gsm: tik op **open in de app**. Op een ander toestel: kies in de authenticator "sleutel invoeren" (op tijd
   gebaseerd) en typ de getoonde sleutel (er is geen QR-code).
4. Vul de code van 6 cijfers in. **Bewaar de 10 herstelcodes** buiten je telefoon; elke code werkt één keer.

Telefoon én herstelcodes kwijt? Op de server (dit logt ook alle sessies uit; je wachtwoord blijft):

```bash
docker compose run --rm app node scripts/create-user.js jouwnaam --zonder-2fa
```

Op de Systeem-pagina zie je ook welke apparaten ingelogd zijn en kun je de andere uitloggen.

**Sleutelbestand `data/secret.key`:** de sleutel van de tweestapsverificatie staat versleuteld in de database. Om ze te
lezen is `data/secret.key` nodig, dat de app zelf maakt en dat **niet in de back-ups zit**. Kopieer het dus niet samen met
de back-ups. Zet je een back-up terug op een **nieuwe server** zonder dat bestand, dan werken de codes uit je app niet
meer: log in met een herstelcode (of gebruik `--zonder-2fa`) en stel de tweestapsverificatie opnieuw in.

Back-ups bevatten wel al je andere gegevens: bewaar ze veilig. Zet je een oudere back-up terug, dan gelden het wachtwoord
en de tweestapsverificatie van dat moment.

### Ollama is NIET van buitenaf bereikbaar

In `docker-compose.yml` heeft `ollama` bewust **geen** `ports:`. Alleen de app bereikt hem via het
interne Docker-netwerk. Controleer dit op je server:

```bash
docker compose port ollama 11434    # moet een fout/lege uitvoer geven
sudo ss -tlnp | grep 11434          # moet LEEG zijn
```

Van buitenaf (vanaf je gsm of pc) moet `http://<server-ip>:11434` **niet** antwoorden.

### Geheimen

`.env`, `data/` (database) en `backups/` staan in `.gitignore` (en dat wordt getest). Zet nooit keys of wachtwoorden
in de code. Controleer voor een commit: `git status` mag geen `.env` tonen.

### Dependencies controleren

```bash
npm run audit          # of: docker compose run --rm app npm audit --omit=dev
```

Doe dit bv. maandelijks, en herbouw daarna: `docker compose build --pull && docker compose up -d`.

---

## Back-ups

Er zijn twee lagen, die elkaar aanvullen:

| Laag | Wat | Waar (op de host) |
|---|---|---|
| **Litestream** | kopieert elke wijziging aan `data/nova.db` doorlopend (72 uur terug in de tijd) | `LITESTREAM_REPLICA_PATH` (standaard `./backups/litestream`) |
| **Snapshots** | elke nacht om 04:00 een volledige kopie via de SQLite backup-API | `BACKUP_PATH` (standaard `./backups/snapshots`) |

Zet beide paden liefst op een **andere schijf**: een kopie op dezelfde schijf beschermt niet tegen een kapotte schijf.
De app moet in de snapshotmap kunnen schrijven:

```bash
sudo mkdir -p backups/snapshots && sudo chown -R 1000:1000 backups/snapshots   # of jouw eigen BACKUP_PATH
```

**Bestaande installatie bijwerken?** Voer dat commando uit vóór `docker compose up -d --build`, anders maakt Docker
de map aan als `root` en mislukken de back-ups (je krijgt daar een melding van).

### Hoe de snapshots werken

- **Planning:** `BACKUP_CRON` (standaard `0 4 * * *`, Europe/Brussels). Was de app toen uit, dan volgt er een bij de volgende
  start (als de laatste ouder is dan 26 uur). Een extra maken kan op **Systeem → Back-ups**.
- **Controle:** elke back-up krijgt een `PRAGMA integrity_check`. Pas daarna wordt hij bewaard.
- **Bewaren:** de nieuwste van elk van de laatste 7 dagen, plus de nieuwste van elk van de 4 weken daarvoor. Snapshots van vandaag
  en gisteren blijven altijd allemaal staan. Oude worden alleen opgeruimd na een geslaagde back-up.
- **Mislukt:** Telegram-melding, en de taak `backup.dagelijks` wordt 🟠 (na twee gemiste dagen 🔴) op de Systeem-pagina.

### Automatisch herstel

Is de database bij het opstarten **corrupt**, leeg of verdwenen (terwijl er back-ups zijn), dan zet de app zelf de nieuwste
geldige snapshot terug en stuurt je een melding. Het stukke bestand blijft bewaard in `data/corrupt/` (laatste 3). Wat na de
snapshot is toegevoegd, ontbreekt dan. Andere fouten (rechten, volle schijf) leiden **niet** tot herstel: de app stopt met een
duidelijke fout. Wil je bewust met een lege database beginnen, verplaats dan ook de snapshotmap.

### Downloaden en terugzetten

**In de app:** Systeem → Back-ups → *Download* of *Terugzetten* (beide vragen je wachtwoord en 2FA-code). Bij terugzetten bewaart de app eerst de huidige gegevens als
`voor-herstel-….db` (laatste 3), herstart ze en moet je opnieuw inloggen, met het wachtwoord van het moment van de back-up.
De automatische herstart steunt op `restart: unless-stopped`; zonder Docker start je de app zelf opnieuw.

**Met het script** (ook als je niet kan inloggen):

```bash
docker compose run --rm app node scripts/restore.js             # overzicht
docker compose run --rm app node scripts/restore.js --latest    # of een bestandsnaam
docker compose restart app litestream                           # hierbij wordt hij teruggezet
```

Herstart na elk herstel ook Litestream (`docker compose restart litestream`), zodat die met de nieuwe database verdergaat.

### Kopie op een tweede apparaat

Een back-up bevat al je gegevens, ook de wachtwoord-hash: bewaar hem op een toestel dat je vertrouwt.

- **Naar je Windows-pc** (PowerShell op de pc, af en toe of via Taakplanner):

  ```powershell
  scp "gebruiker@server:/pad/naar/nova-signal-desk/backups/snapshots/*.db" "$HOME\nova-backups\"
  ```

  Maak de map `nova-backups` eerst één keer aan.
- **Naar een externe schijf** op de server (bv. elke dag om 05:00, via `crontab -e`):

  ```bash
  0 5 * * * rsync -a /pad/naar/nova-signal-desk/backups/snapshots/ /mnt/externe-schijf/nova/
  ```

  Gebruik bewust geen `--delete`: dan neemt de tweede kopie een fout op de eerste niet over.
- **Zonder commando's:** de knop *Download* op de Systeem-pagina.

Een gedownloade back-up terugzetten op een nieuwe server: zet het bestand (met dezelfde naam) in de snapshotmap en gebruik
het script hierboven. Had je tweestapsverificatie aan, zet dan ook `data/secret.key` van de oude server terug in `data/`
(of log in met een herstelcode en stel ze opnieuw in).

### Handmatig herstellen vanaf Litestream

Voor een toestand van vlak vóór een probleem (app gestopt):

```bash
docker compose stop app litestream
mv data/nova.db data/nova.db.kapot
rm -f data/nova.db-wal data/nova.db-shm
docker run --rm -v "$PWD/data:/data" -v "$PWD/backups/litestream:/replica" \
  litestream/litestream:0.3.13 restore -o /data/nova.db file:///replica/nova.db
sudo chown 1000:1000 data/nova.db
docker compose up -d
```

> Let op: ontbreekt `data/nova.db` en start je de app zonder deze stappen, dan herstelt ze zelf vanaf de nieuwste snapshot.

---

## Lokaal ontwikkelen (zonder Docker)

```bash
npm install
cp .env.example .env    # zet COOKIE_SECURE=false en OLLAMA_URL=http://127.0.0.1:11434
npm run user:create -- jouwnaam
npm run dev             # http://localhost:3000
npm test
```

---

## Nieuws & sentiment (Pulse) instellen

RSS-nieuws (CoinDesk, Cointelegraph, Decrypt, The Block) werkt meteen, zonder sleutels. De rest is optioneel; zonder
sleutels slaat Pulse die bron over en meldt dat op het Dashboard.

| Bron | Wat je nodig hebt | `.env` |
|---|---|---|
| Reddit | op reddit.com/prefs/apps een app van het type *script* maken (liefst met een apart account) | `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`, `REDDIT_USERNAME`, `REDDIT_PASSWORD` |
| Bluesky | Instellingen → App-wachtwoorden → nieuw wachtwoord (**niet** je echte wachtwoord) | `BLUESKY_HANDLE`, `BLUESKY_APP_PASSWORD` |
| CryptoPanic | gratis API-key | `CRYPTOPANIC_API_KEY` |

- Bronnen en hun gewicht (en vertrouwde Bluesky-accounts) pas je aan in `config/accounts.yaml`.
- Sentiment komt uit een woordenlijst (`src/sentiment/lexicon.js`), niet uit Ollama. Het is dus snel en voorspelbaar, maar ziet geen sarcasme.
- Een munt krijgt pas een sentiment-score bij minstens 2 berichten en voldoende bronweging; anders geeft Pulse bewust niets.
- Mention-spikes en de pump & dump-waarschuwing hebben minstens 3 dagen geschiedenis nodig.
- Telegram is nog niet ondersteund.

## Het scoringsmodel (advies)

Het advies **KOPEN OVERWEGEN / WACHTEN / VERMIJDEN** komt altijd uit vaste regels in code, nooit uit de AI.
Alle knoppen staan in `config/scoring.yaml` (met uitleg in commentaar):

1. **Basisscore** = gewogen gemiddelde van de deelscores van Radar, Trendline, Pulse (en eigen agents).
   Gewicht per agent op de Agents-pagina × betrouwbaarheid van die agent. Ontbrekende agents verlagen de betrouwbaarheid.
2. **Risico** (Sentinel, 0–1): volatiliteit, liquiditeit, meme-status, BTC-trend, Fear & Greed, unlocks, macro-events,
   pump & dump, extreme beweging. **Eindscore** = basisscore − risico × `risk.penalty` × gewicht van Sentinel.
3. **Advies**: risico ≥ `forceAvoid` → VERMIJDEN · score ≤ `avoid` → VERMIJDEN · score ≥ `buy` → KOPEN OVERWEGEN,
   **behalve** als de betrouwbaarheid te laag is, het risico ≥ `blockBuy`, er geen technische analyse is of het
   risico/rendement onder `minRewardRisk` ligt (dan WACHTEN) · anders WACHTEN.
4. **Niveaus** (uit ATR + steun/weerstand van Trendline): instapzone, stop-loss, doelen, invalidatie en horizon.

Bij elke munt staat onder "Waarom dit advies" welke regel besliste en hoeveel elke agent bijdroeg.

**Rapport van Nova**: na elke volledige ronde (niet erin, dus de ronde wacht er niet op) schrijft Ollama een
overzicht en voor maximaal `report.maxCoinReports` opvallende munten een korte uitleg. Elk antwoord wordt
gecontroleerd op verzonnen cijfers en een ander advies; mislukt dat twee keer, dan verschijnt een automatische tekst.
Is een score nauwelijks veranderd, dan wordt de vorige uitleg hergebruikt.

## Accuraatheid meten (Track record en backtest)

**Live track record** — elk signaal wordt bewaard (ook als de rondes later worden opgeschoond). Elk half uur controleert
de app welke signalen 24 u, 72 u of 7 dagen oud zijn geworden en meet de koersverandering met de 1u-candles van Radar
(slot van de laatst gesloten candle op het signaalmoment en op het meetmoment). Ontbreken er candles, dan staat
de uitkomst als "geen data" in de teller; er wordt nooit iets geschat. De pagina **Track record** toont per meetmoment de trefkans per
adviestype, betrouwbaarheidsniveau, soort munt en munt. "Raak" is gedefinieerd in `config/scoring.yaml` (sectie `accuracy`):

- KOPEN OVERWEGEN: koers ≥ +0,5 % · VERMIJDEN: koers niet gestegen · WACHTEN: geen duidelijke beweging (±2 % / ±4 % / ±7 %).
- Elke trefkans staat naast de **toeval-basis**: hoe vaak zou een willekeurig signaal raak zijn? In een stijgende markt is bijna
  elke koop "raak"; alleen wat daar bovenuit komt telt. Onder 30 metingen zegt de app "te weinig data".
- Signalen op hetzelfde moment zijn niet onafhankelijk (de hele markt beweegt mee), dus "beter dan toeval" is een ruwe indicatie.

**Backtest** — laat het echte model (Trendline + signaal-engine, dezelfde code) los op tot 1000 dagen historische dagcandles
van Binance en vergelijkt een simpele strategie (koop bij KOPEN OVERWEGEN, uit bij stop, doel, VERMIJDEN of na 7 dagen, met
fee en slippage) met gewoon kopen en houden:

```bash
npm run backtest                                       # alle munten met een Binance-paar
npm run backtest -- --coins BTC,ETH --days 730 --save  # --save: zichtbaar op de Track record-pagina
docker compose run --rm app node scripts/backtest.js --save
```

Beperkingen: zonder sentiment en zonder Sentinel-risico (niet historisch beschikbaar), alleen 1d, en één periode. Pas de
gewichten in `scoring.yaml` niet aan op één backtest: dat is aanpassen aan het verleden. Het model dat live draait ziet meer dan de backtest.

## Uitleg bij elk advies ("Waarom?")

Op de pagina van een munt staat onder het signaal de sectie **Waarom?**, in gewone taal en volledig uit de cijfers
berekend (`src/explain/why.js`, zonder AI):

- **Wat er nu gebeurt:** trend, momentum, volume en sentiment met de echte cijfers. Volume wordt vergeleken met de laatste
  *volledige* dag (de lopende dag zou altijd "weinig" lijken).
- **Waarom het zou kunnen stijgen / dalen:** altijd beide kanten, ook als het advies duidelijk één kant op gaat.
- **Scenario's:** wat een slot boven de weerstand of onder de steun zou betekenen, met niveaus, en wanneer het signaal vervalt.
- **Waar je op moet letten:** wat het advies zou veranderen, en komende events (unlocks, Fed/CPI, conferenties) uit het nieuws.
- **Hoe zeker is het model:** hoeveel factoren en agents dezelfde kant op wijzen, wat de betrouwbaarheid verlaagt, en hoe vaak
  eerdere signalen van dit type raak waren (met de toeval-basis ernaast).
- Bij vaktermen staat een **?** met één zin uitleg (woordenlijst: `public/js/glossary.js`, zelf aan te passen).
- Onderaan staan vragen om **door te vragen** in de chat.

In de chat kun je doorvragen: *"Waarom denk je dat SOL zal stijgen?"* en daarna *"Leg die RSI eens uit"* of *"Wat als die
onder steun zakt?"* — een vraag zonder muntnaam die naar het vorige antwoord verwijst, gaat over dezelfde munt. Nova doet geen
voorspellingen en gebruikt voor begrippen de woordenlijst van de app. Koppen van nieuws en sociale media gaan nooit naar het
model. De chat stuurt hierdoor meer gegevens mee: `OLLAMA_NUM_CTX` (standaard 8192) bepaalt de contextlengte van Ollama.

## Zelflerend systeem (Wat heb ik geleerd)

Nova leert uit zijn eigen resultaten, maar voorzichtig en controleerbaar. Elke nacht om 03:00 (`LEARNING_CRON`) draait de
**leer-job**; je kunt hem ook starten met **Nu leren** op de pagina **Geleerd**.

1. **Wat wordt vergeleken:** elk signaal bewaart een momentopname van alles wat de eindscore bepaalde (deelscores, gewichten,
   Trendline-factoren per timeframe, risicofactoren, munttype en marktfase). De leer-job zet die naast wat de koers
   **72 uur** later deed (`learning.horizonHours`, uit de Track record-metingen). Per munt telt hoogstens één signaal per 72 uur,
   anders tel je dezelfde koersbeweging tientallen keren.
2. **Wat is voorspellend:** per factor (agents, trend, RSI/momentum, MACD, Bollinger, volume, steun/weerstand, elke risicofactor,
   plus losse metingen van Fear & Greed, sentiment en mention-spikes) de **samenhang** (rangcorrelatie) met het latere rendement
   (risicofactoren: met de latere maximale daling) — apart voor grote munten en meme coins, en voor een stijgende, dalende of
   zijwaartse markt (afgeleid van de BTC-trend op de dagkaart).
3. **Wat mag veranderen:** enkel **vermenigvuldigers** op de bestaande gewichten (de gewichten van de Agents-pagina, de
   Trendline-factoren en de risicofactoren in `scoring.yaml`). Drempels, risico-blokkades en de adviesregels zelf blijven zoals ze zijn.
4. **Veiligheidsregels** (allemaal in `config/scoring.yaml` → `learning`):
   - pas iets aanpassen vanaf **30 metingen** in die categorie, en alleen bij een duidelijk verband (t ≥ 2);
   - hoogstens **±10 % per gewicht per keer**, nooit onder ×0,25 of boven ×2,5; daarna wacht Nova op 30 nieuwe metingen;
   - een specifiekere categorie (bv. "meme coins in een dalende markt") krijgt alleen een eigen gewicht als ze iets anders laat zien dan de algemenere;
   - **walk-forward:** Nova leert op de oudste 70 % en toetst op de nieuwste 30 %, die het nieuwe model niet gezien heeft.
     Alleen als het nieuwe model daar beter scoort dan het huidige, wordt het overgenomen.
5. **Versies:** elke versie wordt bewaard (signalen dragen hun versie, bv. `v3`). Met **Terug naar deze versie** maak je een
   oudere versie weer actief (als nieuwe versie, de geschiedenis blijft volledig). Met **Leren pauzeren** blijft het model staan.
6. **Jouw feedback:** op de pagina van een munt geef je bij elk signaal een 👍 of 👎, met optioneel een korte opmerking.
   Dat telt mee bij het leren als 0,3 meting (`feedbackWeight`) — samen nooit meer dan de helft van de echte metingen — en
   telt nooit mee in de toets.

De pagina **Geleerd** toont in gewone taal wat er veranderde en waarom (bv. *"Sentiment uit nieuws en sociale media (Pulse)
werkte voor meme coins eerder averechts (samenhang −0,12 over 64 metingen), dus het weegt nu 10 % minder"*), de huidige
aanpassingen, de toetsresultaten, de tabel "Wat is voorspellend?" per categorie, alle versies, je feedback en een logboek.
Neemt Nova een nieuw model over, dan krijg je een Telegram-melding en staat het in de dagelijkse samenvatting.

Eerlijk: in het begin gebeurt er **weken niets** ("te weinig data") — dat is de bedoeling. Signalen op hetzelfde moment zijn niet
onafhankelijk (de hele markt beweegt mee), dus ook een "duidelijk" verband blijft een indicatie. Signalen van vóór deze functie
hebben geen momentopname en tellen niet mee.

## De app gebruiken (Dashboard, muntdetail, agents, chat)

- **Dashboard:** één tabel met alle munten (advies, score, betrouwbaarheid, risico, prijs, 24u-verandering, sentiment-pijl).
  Klik op een kolomkop om te sorteren; filter op advies, meme coins of grote munten, of zoek op naam. Boven de tabel staat
  hoe oud signalen, koersen en sentiment zijn; onderaan het Dashboard staat per databron wanneer ze laatst lukte.
- **Muntdetail** (klik op een munt): grafiek (TradingView Lightweight Charts, lokaal meegeleverd) met EMA20/50/200,
  steun/weerstand en pijlen waar het advies veranderde (1 uur, 4 uur, 1 dag); daaronder het signaal met uitleg, de
  indicatoren, de laatste berichten met bron, wat elke agent vindt en wanneer elke bron laatst bijgewerkt is.
- **Agents:** per persoon wat hij nu doet en wat hij concludeert (uit zijn laatste resultaten, zonder AI), met de aan/uit-schakelaar en het gewicht.
- **Chat:** vragen aan Nova over de gegevens in de app. De code zoekt zelf de relevante gegevens bij je vraag (genoemde munten,
  markt/overzicht, track record, agents) en geeft die als vaste JSON aan Ollama; het antwoord wordt gecontroleerd op getallen die
  niet in die gegevens staan (die krijgen een waarschuwing). Zo hangt het niet af van het "tool calling" van een klein model.
  Ollama uit? Dan krijg je de ruwe gegevens bij je vraag. Je kunt een foto van een grafiek toevoegen (PNG/JPEG/WebP, max. 4 MB,
  wordt in je browser verkleind); die gaat naar `OLLAMA_VISION_MODEL`, wordt niet bewaard en het antwoord is een indruk, geen analyse.
  Berichten van externe bronnen (Reddit, RSS) gaan nooit naar het model. Gesprekken blijven 90 dagen in je eigen database; "Gesprek wissen" verwijdert ze meteen.

## Mijn crypto (je eigen posities)

Op de pagina **Mijn crypto** voer je zelf je aankopen en verkopen in (munt, aantal, prijs per stuk in euro of dollar, datum,
eventueel kosten en een notitie). Meerdere aankopen per munt kan. Alles staat alleen in je eigen database (en dus ook in de
back-ups); er is **geen koppeling met een wallet of exchange** en de app plaatst nooit orders. Alleen munten uit
`config/coins.yaml` kun je bijhouden.

- **Via de chat:** *"Ik heb 0,5 SOL gekocht aan 180 dollar"* (ook `gisteren`, een datum, `verkocht`, `met 2 euro kosten`).
  Dit wordt met vaste regels begrepen (niet door de AI), eerst getoond en pas opgeslagen als je op **Bevestigen** klikt.
  "aan 180" is de prijs per stuk; "voor 90" is het totaalbedrag.
- **Per positie:** huidige waarde, winst/verlies in euro en %, gemiddelde aankoopprijs (met kosten) en het signaal van Nova.
  Dollarprijzen worden omgerekend met de wisselkoers van de aankoopdag (ECB via Frankfurter); is die niet op te halen, dan
  staat erbij dat de koers geschat is.
- **Bewaking** (elk kwartier en na elke analyse-ronde):

| Status | Wanneer |
|---|---|
| 🔴 echt slecht | je stop-loss is bereikt · dagslot onder een belangrijke steun of onder het invalidatieniveau van enkele dagen eerder · recente breuk onder EMA200 (dagkaart) · zwaar negatief nieuws (hack, delisting, rechtszaak …) · een pump & dump zakt in |
| 🟠 opletten | momentum zwakt af · negatief sentiment · belangrijke steun of je stop-loss komt dichtbij · al langer onder EMA200 · advies VERMIJDEN of hoog risico · token-unlock gepland · twijfelachtig nieuws |
| 🟢 gezond | niets van het bovenstaande, mét verse koersgegevens |
| ⚪ onbekend | te weinig of verouderde gegevens (dan zeggen we niet dat het goed gaat) |

  Bij 🟠 en 🔴 staat er **waarom**, met de keuzes (houden, deels verkopen/winst nemen, stop-loss, verkopen overwegen) en de
  voor- en nadelen. Er wordt niets aanbevolen: jij kiest. Een slechtere status geldt meteen, een betere pas als ze 2 uur
  aanhoudt. Drempels: `config/scoring.yaml` → `portfolio`.
- **Stop-loss en doelprijs** per positie (euro of dollar): je krijgt één melding als de koers ze bereikt, ook bij een korte
  uitschieter tussen twee controles (op basis van de uurcandles). Na het aanpassen wordt de prijs opnieuw bewaakt.
- **Meldingen (Telegram):** meteen bij een wissel naar 🔴 of 🟠 en bij stop/doel; je posities staan ook in de samenvatting van 08:00.

Let op: de nieuwsherkenning werkt met trefwoorden in (Engelstalige) koppen en kan zich vergissen; lees het bericht zelf.
Een app die elk kwartier kijkt, is geen vervanging voor een echte stop-order bij je exchange.

## Nepgeld-modus

De app staat standaard in **nepgeld-modus** en zegt dat bovenaan elke pagina: begin pas met echt geld als het
nepgeld-portfolio over een langere periode goed scoort. Je vindt het onder **Mijn crypto → 🧪 Nepgeld**.

- **De signalen volgen:** een verzonnen rekening (standaard € 1.000, aan te passen bij opnieuw beginnen) koopt bij
  KOPEN OVERWEGEN (maximaal 15 % van de rekening per munt, hoogstens 6 munten) en verkoopt bij de stop-loss, een dagslot
  onder het invalidatieniveau of VERMIJDEN. Elke order kost fee en slippage. Controle elk kwartier en na elke ronde.
- **Vergelijking:** naast "BTC kopen en houden" over dezelfde periode, met de grootste daling, het aantal afgesloten
  trades en de betaalde kosten. Pas na 90 dagen en 20 afgesloten trades geeft de app een oordeel.
- **Zelf oefenen:** een tweede nepgeld-rekening waarop je zelf koopt en verkoopt.
- **Uitzetten:** de melding bovenaan verdwijnt als je zelf kiest voor echt geld. Aan de app verandert dan verder niets:
  ze plaatst nooit orders.

Instellingen: `config/scoring.yaml` → `paper`.

## Verlieslimiet

Onder **Mijn crypto → Echte posities** stel je een maximaal verlies per **week** en per **maand** in, in euro of procent.
Verlies = (waarde aan het begin van de periode + aankopen) − (waarde nu + verkopen).

- Is de grens bereikt, dan krijg je een rustige melding, verschijnt er een balk bovenaan en toont de app **geen
  koopsignalen** tot de volgende maandag of de eerste van de maand (KOPEN OVERWEGEN staat er als WACHTEN, zonder
  instapzone). Bewaking, stop-loss-meldingen en verkoopsignalen werken gewoon door.
- Het model, het track record, de leer-job en het nepgeld-portfolio blijven met de echte signalen rekenen.
- Een pauze blijft staan tot het einde van de periode, ook als je de grens daarna verhoogt. Was een transactie verkeerd
  ingevoerd, verwijder die dan: klopt de pauze niet meer, dan vervalt ze.
- Voer je veel trades kort na elkaar in (standaard 4 binnen een uur), dan zegt de app dat ook (`config/scoring.yaml` → `limits`).
- Munten zonder actuele koers tellen niet mee en worden genoemd. De beginwaarde wordt met de laatste wisselkoers omgerekend.

## Op je telefoon: installeren, pushmeldingen, offline

Hiervoor moet de app via **https** bereikbaar zijn (Caddy regelt dat).

- **Installeren:** Android (Chrome): menu → *App installeren*. iPhone (Safari): deelknop → *Zet op beginscherm*.
- **Pushmeldingen:** **Systeem → Pushmeldingen → Aanzetten op dit toestel**, en daarna eventueel een testbericht. Je krijgt
  dezelfde meldingen als via Telegram, ernaast of in plaats daarvan. Op een iPhone werkt dit alleen in de geïnstalleerde app.
  Uitloggen verwijdert het abonnement van dat toestel.
- **Sleutels:** de app maakt zelf VAPID-sleutels aan in `data/vapid.json` (of zet `VAPID_PUBLIC_KEY` en
  `VAPID_PRIVATE_KEY` in `.env`). Ze zitten niet in de database-back-ups: raak je ze kwijt, of zet je een back-up terug,
  zet de meldingen dan opnieuw aan op je toestellen.
- **Offline:** zonder verbinding toont het Dashboard de laatst geladen gegevens, met datum en tijd. De andere pagina's
  hebben een verbinding nodig. Uitloggen wist die bewaarde gegevens.

## Watchlist en prijsalarmen

**Dashboard → 👀 Watchlist:** munten volgen die je niet hebt. Alarmen: koers boven of onder een prijs (euro of dollar),
een verandering in %, of een wissel van het advies. Ze komen via Telegram en/of pushmelding. Instellen kan ook in de chat
("Stuur me een bericht als ETH onder 2200 zakt"); zonder valuta is dat in euro, en je moet het eerst bevestigen.

- Een prijsalarm gaat één keer af; daarna kun je het weer aanzetten.
- Controle om de 15 minuten en na elke ronde, ook op uitschieters volgens de uurcandles. Het is dus geen order bij een
  exchange en het bericht komt niet op de seconde.
- Alleen munten uit `config/coins.yaml`.

## Scam-check

**Dashboard → 🔍 Scam-check** (en in de chat bij een contractadres, een meme coin of een vraag naar oplichting):
honeypot, koop- en verkooptaks, vergrendelde/verbrande liquiditeit, aandeel van de 10 grootste wallets, mint- en
blokkeerrechten, leeftijd en grootte van de liquiditeit. Bronnen: GoPlus Security, DexScreener en GeckoTerminal (gratis,
zonder sleutel); het officiële contract van een gevolgde munt komt van CoinGecko.

- De uitslag is een risicoscore van 0 tot 100 met uitleg per punt. Er staat nooit "veilig": een controle die niet lukt,
  staat op "onbekend".
- Zoek je op naam, let dan op namaakversies: vergelijk het contractadres met de officiële bron van het project.
- Munten met een eigen blockchain (BTC, DOGE, …) hebben geen token-contract.

## Calculator, dagboek en belastingoverzicht

Alle drie onder **Mijn crypto**.

- **🧮 Calculator:** budget + maximaal verlies per trade (%) + stop-afstand → het maximale bedrag voor één munt. De stop
  komt uit het signaal of vul je zelf in; bij hoger risico wordt het bedrag kleiner, en er gelden grenzen per munt en voor
  meme coins. Je krijgt een waarschuwing als je portfolio te eenzijdig is. Instellingen: `config/scoring.yaml` → `sizing`.
- **📓 Dagboek:** noteer bij elke aankoop of verkoop waarom. Na 7 en 30 dagen volgt een terugblik, en vanaf 5 transacties
  zoekt de app patronen (bijvoorbeeld vaak kopen na een grote stijging). Vaste regels, geen AI.
- **🧾 Belasting:** alle transacties met datum, aantal, prijs in euro en gerealiseerd resultaat per jaar, als CSV of PDF.
  Methode: gemiddelde aankoopprijs inclusief kosten. **Een hulpmiddel, geen fiscaal advies.**

## Euro of dollar

Standaard staat alles in euro, omgerekend met de ECB-koers. Met de knop **€ / $** bovenaan wissel je. Koersen, grafieken
en niveaus worden met de koers van nu omgerekend (ook oude punten in een grafiek). Zonder wisselkoers toont de app dollar.
Het belastingoverzicht en de nepgeld- en verliesbedragen worden altijd in euro berekend.

## Weekrapport

Zondag om 19u (`WEEKLY_REPORT_CRON`) krijg je een melding met de markt van de week, je portfolio, hoe juist de signalen
waren, wat de agent leerde en welke events eraan komen. De pagina staat onder **Dashboard → 🗓️ Weekrapport**. Events komen
uit het verzamelde nieuws; een Fed- of CPI-datum die niet in de bronnen stond, ontbreekt.

## Radar voor nieuwe munten

**Dashboard → 🆕 Nieuwe munten.** Elk half uur (`DISCOVERY_CRON`) zoekt de app nieuwe tokens op DexScreener en
GeckoTerminal, zonder AI.

1. Een token wordt pas na 24 uur bekeken. Een grof filter op liquiditeit en volume gooit het meeste weg.
2. Wat overblijft krijgt de volledige scam-check, plus houders, website/sociale media, noteringen (CoinGecko) en
   vermeldingen in het verzamelde nieuws.
3. Oordeel: 🔴 waarschijnlijk oplichting, ⚠️ hoog risico of 🟡 interessant om te volgen. Alleen 🟡 wordt gemeld, met een
   maximum per dag. De pagina toont alles, ook waarom iets genegeerd werd.

- **De meeste nieuwe tokens verliezen binnen korte tijd het grootste deel van hun waarde.** 🟡 is geen aankoopadvies.
- De leeftijd telt niet mee in het oordeel (elke munt van de radar is jong); ze staat wel bij de risico's.
- De 🟡-munten worden na 1, 7 en 30 dagen nagemeten. Doen ze het slecht, dan maakt de leer-job de drempels strenger
  (nooit losser dan in de config).
- Nieuwe munten van CoinGecko en aankondigingen van exchanges als aparte bron zitten er niet in (de CoinGecko-lijst is
  betalend).
- Instellingen: `config/scoring.yaml` → `discovery`.

## Hype-modus

**Dashboard → 🔥 Hype.** Voor lanceringen rond bekende namen, en voor tokens die je van dichtbij wil volgen.

- **Melding van een lancering:** als minstens twee bronnen (of het officiële account) een token van een bekende naam
  aankondigen. Het officiële contract komt **alleen** van de startpagina (`domains`) of het Bluesky-account (`bluesky`)
  dat je in `config/scoring.yaml` → `hype.names` invult. Standaard zijn die leeg: dan zegt de app dat het adres niet te
  bepalen is. Andere tokens met dezelfde naam staan als mogelijke nep-versie.
- **Volgen:** maximaal 3 tokens tegelijk, elke 3 minuten (`HYPE_CRON`), 14 dagen lang. Een token zet je erin met het
  contractadres, vanuit een melding, of vanuit de watchlist.
- **Verkoopalarmen:** trailing stop (standaard 20 % onder het hoogste punt), liquiditeit of volume valt weg, veel meer
  verkopen dan aankopen, makers of grote wallets houden minder, dalende aandacht, naderende unlock. Elk alarm noemt de
  opties; de app doet zelf niets.
- **Ik heb dit token:** vul op de tokenkaart je aankoopprijs, datum en trailing stop in. Er is geen gratis bron voor
  unlock-schema's; een datum kun je zelf invullen.
- Alarmen komen met enkele minuten vertraging. Bij een snelle crash kan de koers dan al veel lager staan.

## Meldingen via Telegram en bewaking

De app kan je een Telegram-bericht sturen bij: een **nieuw sterk signaal** (KOPEN OVERWEGEN dat het vorige keer niet was),
een **pump & dump-waarschuwing**, een **probleem met de app zelf** (en één bericht als het opgelost is) en elke ochtend om
**08:00** (Europe/Brussels) een **samenvatting**. De app stuurt alleen berichten; ze luistert nooit naar Telegram, dus er is geen
commando-kanaal dat misbruikt kan worden. De tekst komt uit het rekenmodel, niet uit de AI.

Instellen (optioneel, gratis):

1. Open Telegram, praat met **@BotFather**, stuur `/newbot` en kopieer het token.
2. Stuur je nieuwe bot een bericht (bv. "hallo"), open `https://api.telegram.org/bot<TOKEN>/getUpdates` in je browser en lees `"chat":{"id":…}`.
   Doe dat op je eigen toestel en deel het token met niemand.
3. Zet in `.env`: `TELEGRAM_BOT_TOKEN=…` en `TELEGRAM_CHAT_ID=…`, en herstart (`docker compose up -d`).
4. Open **Systeem → Meldingen** en klik "Stuur een testbericht".

Zonder Telegram werkt alles gewoon; meldingen gaan dan als pushmelding naar je toestellen (zie hierboven) of staan alleen op de
Systeem-pagina (status "niet verstuurd").

**Hartslag-bewaking** (elke minuut, zie Systeem → Bewaking, met 🟢/🟠/🔴):

| Wat | 🟠 | 🔴 (= Telegram-melding) |
|---|---|---|
| Achtergrondtaak | laatste poging mislukt, of 1,5× het interval niet gelukt | 2× het interval + 10 min niet gelukt |
| Databron | faalt | faalt al langer dan `MONITOR_SOURCE_FAIL_MINUTES` (standaard 60) |
| Ollama | reageert niet | reageert al `MONITOR_OLLAMA_MINUTES` (standaard 5) niet |
| Schijf | bijna op de grens | ≥ `MONITOR_DISK_PCT` (standaard 90 %) vol, of < 500 MB vrij |
| Database | — | niet bereikbaar |

Elk probleem wordt één keer gemeld en één keer als opgelost, ook na een herstart van de app (de toestand staat in de database).
Direct na een start krijgen taken eerst de tijd om te lopen. De bewaking kan zichzelf niet controleren: laat daarom een externe dienst
(bv. UptimeRobot, gratis) `https://nova.jouwdomein.be/health` pingen; dat geeft `"status":"degraded"` zodra er een 🔴 is.

## Zelf een agent maken

Elke agent is **één bestand** in `src/agents/`. Nova laadt automatisch elk `.js`-bestand in die map
(behalve bestanden die met `_` beginnen). Je hoeft nergens anders code aan te passen.

### Stap voor stap: een "volume-alarm"-agent

1. **Kopieer het sjabloon**

   ```bash
   cp src/agents/_template.js src/agents/volume-alarm.js
   ```

2. **Pas de beschrijving aan** bovenaan het bestand:

   ```js
   export default {
     name: 'volume-alarm',
     description: 'Waarschuwt als het volume plots veel hoger is dan normaal.',
     icon: '🔊',
     schedule: null,          // alleen in de volledige analyse-ronde
     dependsOn: ['radar'],    // heeft de marktdata van Radar nodig
     usesAI: false,           // geen Ollama → niet in de AI-wachtrij
     defaultWeight: 0.2,      // nieuwe agent: laag gewicht tot hij zich bewijst
   ```

3. **Schrijf `run(context)`**. Je krijgt de resultaten van je afhankelijkheden in
   `context.results` en geeft per munt een deelscore terug:

   ```js
     async run(context) {
       const coins = {};
       for (const symbol of context.coins) {
         const radar = context.results.radar?.coins?.[symbol];
         const ratio = radar?.factors?.volume_ratio;   // voorbeeld-factor van Radar
         if (ratio == null) continue;                  // geen data → niet gokken
         coins[symbol] = {
           score: ratio > 3 ? 15 : 0,                  // -100 … +100
           confidence: 0.4,                            // 0 … 1
           pros: ratio > 3 ? [`Volume ${ratio.toFixed(1)}× hoger dan gemiddeld`] : [],
           cons: [],
           warnings: ratio > 3 ? ['Plotse volumepiek: check of er nieuws is'] : [],
           factors: { volume_ratio: ratio },           // voor de leer-job
         };
       }
       return { coins, meta: { note: `${Object.keys(coins).length} munten bekeken` } };
     },
   };
   ```

4. **Herstart de app**: `docker compose restart app`.

5. **Kijk op de Agents-pagina.** Je ziet of de agent geladen is (anders staat bovenaan de
   foutmelding, bv. een ontbrekende `description`), wanneer hij draaide, hoe lang het duurde en of er
   fouten waren. Je kan hem daar aan/uit zetten en zijn gewicht aanpassen.

### Regels van het contract

| Veld | Verplicht | Uitleg |
|---|---|---|
| `name` | ✔ | kleine letters/cijfers/streepjes, uniek |
| `description`, `icon` | ✔ | getoond in de UI |
| `run(context)` | ✔ | async functie, geeft `{ coins, meta }` terug |
| `schedule` | | cron (Europe/Brussels) om zelfstandig te draaien, of `null` |
| `dependsOn` | | agents die eerst klaar moeten zijn (mislukt er één → deze agent wordt overgeslagen) |
| `optionalDeps` | | agents die eerst draaien als ze in de ronde zitten; mislukken ze, dan krijg je `null` |
| `usesAI` | | `true` → via de AI-wachtrij (één AI-taak tegelijk) |
| `timeoutMs` | | max. duur, standaard `AGENT_TIMEOUT_MS` |
| `defaultWeight` | | startgewicht 0–5, standaard 0.2 (de leer-job past het daarna voorzichtig aan) |

- Een fout (`throw`) of time-out in je agent stopt Nova niet: de andere agents gaan gewoon door,
  en de ronde toont dat jouw agent ontbrak. Agents die van de jouwe afhangen worden overgeslagen.
- Scores worden begrensd op -100…+100 en betrouwbaarheid op 0…1. Ongeldige munten worden
  genegeerd en gemeld.
- Geef `context.signal` mee aan `fetch()` zodat een time-out je agent echt kan stoppen.
- Verzin nooit data: laat een munt weg of zet een waarschuwing.
- **Leren:** je agent doet automatisch mee met de leer-job (knop `agent.<naam>`): blijkt zijn score voorspellend, dan gaat
  zijn gewicht met hoogstens 10 % per keer omhoog. `context.model` bevat het actieve geleerde model, mocht je agent zelf
  iets per munttype of marktfase willen bijstellen (zie `src/learning/segments.js`).

---

## Projectstructuur

```
src/
  server.js, app.js, context.js   opstart, Express-app, samenstelling
  config/                         .env- en YAML-validatie
  db/                             SQLite, migraties, repositories
  backup/                         snapshots, retentie, herstel
  auth/                           wachtwoorden, sessies, CSRF, rate limiting, tweestapsverificatie (totp.js, twoFactor.js)
  core/                           Nova (orchestrator), agent-contract/-loader, AI-wachtrij, planner
  agents/                         plug-in agents (+ _template.js)
  notify/                         Telegram, Web Push (push.js, webpush.js), dedup (notifier.js), signaal- en dagmeldingen (alerts.js)
  paper/                          nepgeld-modus
  watch/, scam/, sizing/          watchlist en alarmen, scam-check, positiegrootte
  journal/, tax/, weekly/         trading-dagboek, belastingoverzicht (CSV/PDF), weekrapport
  money/                          weergave in euro of dollar
  discovery/, hype/               radar voor nieuwe munten, hype-modus
  guard/                          verlieslimiet (limits.js) en de gepauzeerde weergave van signalen
  accuracy/, backtest/            uitkomsten meten, trefkans vs. toeval, backtest-engine
  scoring/                        signaal-engine (engine.js), niveaus (tradeLevels.js), basisscore (aggregate.js)
  portfolio/                      Mijn crypto: posities (ledger.js), bewaking (status.js), keuzes, chatherkenning, dienst
  explain/                        de "Waarom?"-sectie: teksten uit de cijfers (why.js) + gegevens verzamelen (service.js)
  learning/                       zelflerend systeem: kenmerken + narekenen (features.js), leer-job (learner.js),
                                  segmenten (segments.js), statistiek (stats.js), uitleg (explain.js), dienst (service.js)
  llm/                            Ollama-client
  chat/                           chat met Nova: gegevens bij de vraag zoeken (context.js) en antwoord schrijven (chat.js)
  routes/                         API-routes
public/                           PWA zonder build-stap (Preact + htm + lightweight-charts)
config/                           coins.yaml, accounts.yaml, scoring.yaml — zelf aan te passen
scripts/                          create-user.js, backtest.js, restore.js
test/                             node:test
```
