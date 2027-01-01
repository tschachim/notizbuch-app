# Notizbuch – Android-App

Rahmenlose WebView-Hülle um https://tschachim.github.io/notizbuch-app/
(DECISIONS #30). Die App lädt immer die aktuelle Website – neue Funktionen
der Web-App kommen ohne App-Update an. Seit Version 2.0 (DECISIONS #140)
kann die App zusätzlich die Android-Spracherkennung für den Mikrofon-Knopf
im Chat benutzen.

Download (fester Link):
https://github.com/tschachim/notizbuch-app/releases/download/android-apk/notizbuch.apk

## Umstieg von Version 1.0 auf die neue App

Seit Version 2.0 hat die App eine eigene Kennung (DECISIONS #143). Sie wird
**neben** der alten App installiert und übernimmt deren Verbindung (Owner, Repo,
PAT, API-Key, Link-Provider). Nichts muss neu eingetippt werden. Beide Apps
heißen „Notizbuch“; die alte erkennt man in der App-Info an Version 1.0, nach
dem Umzug kann sie weg.

1. Die alte App öffnen. Oben steht „Es gibt eine neue App mit
   Spracheingabe.“
2. „1. Herunterladen“ antippen, `notizbuch.apk` öffnen und installieren; ggf.
   „Installation aus dieser Quelle erlauben“ bestätigen. Hinweise von Play
   Protect („unbekannte App“) mit „Trotzdem installieren“ bestätigen.
3. Zurück in der alten App „2. In neue App übernehmen“ antippen.
4. In der neuen App „Übernehmen“ antippen.
5. Mikrofon-Knopf im Chat antippen → Android fragt nach dem Mikrofon →
   **„Bei Nutzung der App zulassen“**. Sprechen; der Text erscheint im Feld.

## Spätere Updates

Neues APK über denselben Link herunterladen und einfach darüber installieren
(„Aktualisieren“). Verbindung, PAT und API-Key bleiben erhalten.

## Spracheingabe in der App

- Antippen startet, Sprechpause oder erneutes Antippen beendet; der Text wird
  an vorhandenen Text angehängt, nie automatisch gesendet.
- Erkannt wird über den Sprachdienst des Geräts (in der Regel „Speech
  Services by Google“), das Audio geht also an Google – wie beim
  Mikrofon der Gboard-Tastatur.
- Mikrofon versehentlich verweigert: Der Hinweis im Chat bietet
  „Einstellungen öffnen“ an → Berechtigungen → Mikrofon → „Bei Nutzung der
  App zulassen“.
- Klappt etwas nicht: Einstellungen (Zahnrad) → „Spracheingabe
  (Android-App)“ → „Diagnose anzeigen“ und den Text an Claude geben. Dort
  lässt sich zum Test auch auf den „WebView-Erkenner“ umschalten – ohne neues
  APK.

## Für den Betreiber: Signierschlüssel

- Ablage: `%USERPROFILE%\source\repos\Notebook\Notizbuch-Signatur`
  (Schlüssel `notizbuch-release.p12`, Zertifikat, `passwort.txt`).
- Schlüssel und Passwort liegen auf Nutzerwunsch gemeinsam auf dem PC: kein
  Passwortmanager nötig, aber wer den Ordner lesen kann, kann Updates
  signieren.
- Ohne Schlüssel und Passwort gibt es keine Updates mehr über die
  installierte App; den Ordner deshalb an einem zweiten Ort sichern.
- GitHub-Secrets erneut hinterlegen (PowerShell):

  ```powershell
  $d = "$env:USERPROFILE\source\repos\Notebook\Notizbuch-Signatur"
  gh secret set NOTIZBUCH_KEYSTORE_BASE64 --repo tschachim/notizbuch-app --body ([Convert]::ToBase64String([IO.File]::ReadAllBytes("$d\notizbuch-release.p12")))
  gh secret set NOTIZBUCH_KEYSTORE_PASSWORD --repo tschachim/notizbuch-app --body (Get-Content "$d\passwort.txt" -Raw).Trim()
  ```

- Der Schlüssel-Alias `notizbuch` ist kein Geheimnis und steht als Konstante
  `NOTIZBUCH_KEY_ALIAS` im Workflow (als Secret maskierte GitHub jedes
  „notizbuch“ im Log). Der öffentliche SHA-256-Fingerabdruck des Zertifikats
  steht als `EXPECTED_CERT_SHA256` in `.github/workflows/android.yml`.
- Der Schlüssel kommt **nie** ins Repo (`.gitignore`: `*.p12`, `*.jks`,
  `*.keystore`, `keystore.properties`). Der Workflow bekommt ihn nur über die
  zwei Secrets; das Passwort wird nie ausgegeben.

## Für den Betreiber: Bauen und Veröffentlichen

- Änderungen unter `android/` zuerst auf einen **Branch** pushen: Der Job
  „check“ baut Debug + Lint, macht mit den Secrets einen signierten
  Probebuild mit allen Prüfungen (nichts wird veröffentlicht) und – optional –
  einen Emulator-Smoke-Test der Spracheingabe-Brücke.
- Erst danach auf `main`: Der Job „release“ baut signiert, prüft
  Zertifikat-Fingerabdruck, RECORD_AUDIO, „nicht debuggable“ und
  versionCode > veröffentlicht (nur bei gleichem Paketnamen) – und ersetzt
  erst dann das Release „android-apk“. Scheitert etwas, bleibt das alte Release
  unverändert.
- `versionCode` in `android/app/build.gradle` bei **jeder** APK-Änderung um 1
  erhöhen. Der Job „release“ scheitert absichtlich, wenn der versionCode nicht
  größer ist als der des veröffentlichten APK – auch bei einem Push auf
  `main`, der nur den Workflow ändert. Das bisherige Release bleibt dann
  unberührt; für eine reine Workflow-Änderung ist das Rot also erwartet.
- Startet der erste Push eines neuen Branches den Lauf nicht (Pfad-Filter
  des Workflows), von Hand anstoßen:
  `gh workflow run android.yml --ref <branch>`.
- Der Smoke-Test ist **nicht blockierend** (`continue-on-error`): ein grüner
  Workflow sagt allein nichts, das Log des Jobs „smoke“ gehört gelesen. Der
  CI-Emulator hat kein Mikrofonsignal; erwartet sind Erkennungsfehler, aber
  immer genau ein „end“ pro Sitzung.
- Pull-Requests aus Forks haben keinen Zugriff auf die Secrets: dort laufen
  nur Debug-Build und Lint, der signierte Probebuild wird übersprungen.
- Das Debug-APK aus dem Artefakt „notizbuch-debug-NICHT-INSTALLIEREN“ hat
  eine andere Signatur als die Release-App und darf nicht installiert
  werden (ein Update scheitert an der Signatur; nach einer Deinstallation
  wären Verbindung, PAT und API-Key weg).
