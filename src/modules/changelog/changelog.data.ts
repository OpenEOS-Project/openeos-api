import type { ChangelogEintrag, ChangelogVersionsArt } from './changelog.types';

/**
 * Was sich in OpenEOS geändert hat — für Leute geschrieben, die das
 * System benutzen, nicht für Entwickler.
 *
 * Diese Datei ist die einzige Quelle: die Website holt sie über den
 * öffentlichen Endpunkt, und die Oberfläche zeigt daraus beim Anmelden,
 * was seit dem letzten Besuch dazugekommen ist. Zwei gepflegte Listen
 * würden binnen eines Monats auseinanderlaufen.
 *
 * Bewusst keine Ableitung aus Git: eine Commit-Liste erklärt niemandem,
 * was er jetzt anders machen kann. Jeder Eintrag beantwortet genau das.
 *
 * Neueste zuerst. Datum im Format JJJJ-MM-TT.
 */
export const CHANGELOG: ChangelogEintrag[] = [
  // ---------------------------------------------------------------------
  // Registrierung: Tippfehler, unbestaetigte Konten, neues Passwort
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-23',
    art: 'verbessert',
    titel: {
      de: 'Registrierung: Tippfehler in der Adresse fallen sofort auf',
      en: 'Sign-up: typos in the address show up right away',
    },
    kurz: {
      de: 'Kommen unter der eingegebenen E-Mail-Adresse keine Mails an, sagt dir das Formular gleich Bescheid. Konten, die niemand bestätigt, löschen wir nach etwa einer Woche.',
      en: 'If the email address you enter cannot receive mail, the form tells you right away. Accounts that nobody confirms are deleted after about a week.',
    },
    text: {
      de: 'Bestätigst du dein neues Konto nicht, erinnern wir dich nach einem Tag einmal per E-Mail, mit neuem Link und dem Datum der Löschung. Danach kannst du dich jederzeit neu registrieren. Meldest du dich in einem unbestätigten Konto zuerst über einen Anmeldelink an, gilt das Passwort aus der Registrierung nicht mehr. Darauf weist dich OpenEOS jetzt hin und führt dich direkt zu der Stelle, an der du ein neues festlegst.',
      en: 'If you do not confirm your new account, we remind you once by email after a day, with a new link and the date of deletion. After that you can register again at any time. If you first sign in to an unconfirmed account with a login link, the password from the registration no longer works. OpenEOS now tells you so and takes you straight to where you set a new one.',
    },
  },
  // ---------------------------------------------------------------------
  // Eine Meldung bei fehlgeschlagener Anmeldung
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-21',
    art: 'verbessert',
    titel: {
      de: 'Anmeldung klappt nicht? Der Anmeldelink ist einen Klick entfernt',
      en: 'Can’t sign in? The login link is one click away',
    },
    kurz: {
      de: 'Klappt die Anmeldung mit Passwort nicht, zeigt die Seite immer dieselbe Meldung und bietet dir direkt den Anmeldelink per E-Mail an.',
      en: 'If signing in with a password fails, the page always shows the same message and offers you the login link by email right there.',
    },
    text: {
      de: 'Die Meldung nennt keinen Grund mehr, etwa eine Pause nach mehreren falschen Passwörtern. Darüber informiert dich weiterhin eine E-Mail. Ist dein neues Konto noch nicht bestätigt, schicken wir dir die Bestätigungsmail beim Anmelden noch einmal.',
      en: 'The message no longer gives a reason, such as a pause after several wrong passwords. An email still tells you about that. If your new account is not confirmed yet, we send you the confirmation email again when you sign in.',
    },
  },
  // ---------------------------------------------------------------------
  // Betriebsart je Veranstaltung
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-21',
    art: 'neu',
    titel: {
      de: 'Betriebsart für jede Veranstaltung einzeln',
      en: 'Operating mode for each event',
    },
    kurz: {
      de: 'Du wählst jetzt für jede Veranstaltung, ob sie mit „Nur Bons“, „Bargeldlos“ oder „Alle Funktionen“ läuft. Die Einstellung der Organisation ist die Vorgabe für neue Veranstaltungen.',
      en: 'You now choose for each event whether it runs with “Orders only”, “Cashless” or “All features”. The organization setting is the default for new events.',
    },
    text: {
      de: 'Das Sommerfest mit Bargeld, das Vereinsheim bargeldlos, der Kuchenverkauf nur mit Bons: Das geht jetzt nebeneinander. Die Betriebsart wählst du beim Anlegen der Veranstaltung oder später auf ihrer Seite. Kasse, Shop, Bons und Berichte richten sich nach der Veranstaltung. Deine bestehenden Veranstaltungen behalten die Betriebsart, die deine Organisation bisher hatte. Unter Einstellungen → Betriebsart legst du nur noch die Vorgabe für neue Veranstaltungen fest; bestehende ändern sich dadurch nicht. Ändern dürfen Admins, und jeder Wechsel steht im Verlauf. Nach der ersten echten Bestellung und nach dem Ende einer Veranstaltung bleibt ihre Betriebsart fest. Für Bargeld gilt weiter: In Deutschland geht es nur mit aktiver Cloud-TSE, egal welche Betriebsart du wählst.',
      en: 'The summer fair with cash, the clubhouse cashless, the cake sale with order tickets only: you can now run them side by side. You choose the operating mode when you create the event or later on its page. POS, shop, tickets and reports follow the event. Your existing events keep the operating mode your organization had so far. Under Settings → Operating mode you now only set the default for new events; existing ones do not change. Admins can change it, and every change is recorded in the history. After the first real order and after the end of an event its operating mode stays fixed. For cash nothing changes: in Germany it needs an active Cloud TSE, whichever operating mode you choose.',
    },
  },
  // ---------------------------------------------------------------------
  // Registrierung mit einer schon vergebenen Adresse
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-21',
    art: 'verbessert',
    titel: {
      de: 'Schon ein Konto? Der Weg zur Anmeldung kommt per Mail',
      en: 'Already have an account? The way to sign in comes by email',
    },
    kurz: {
      de: 'Registrierst du dich mit einer Adresse, zu der es schon ein Konto gibt, bekommst du eine Mail mit dem Weg zur Anmeldung.',
      en: 'If you register with an address that already has an account, you get an email that shows you how to sign in.',
    },
    text: {
      de: 'Hast du vergessen, dass du schon ein Konto hast, und registrierst dich noch einmal, schicken wir dir eine Mail mit den Links zur Anmeldung und zu „Passwort vergessen“. Dein bestehendes Konto bleibt dabei, wie es ist.',
      en: 'If you forgot that you already have an account and register again, we send you an email with the links to sign in and to “Forgot password”. Your existing account stays as it is.',
    },
  },
  // ---------------------------------------------------------------------
  // OpenEOS-Hinweis auf Belegen, Tischkarten und Kundenanzeige
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'neu',
    titel: {
      de: 'Kleiner OpenEOS-Hinweis auf Bon, Tischkarte und Kundenanzeige',
      en: 'Small OpenEOS note on receipts, table cards and the customer display',
    },
    kurz: {
      de: 'Ganz unten steht jetzt klein „Kasse: OpenEOS · openeos.de“. Auf dem gedruckten Bon schaltest du das unter Drucker → Bon-Workflows → Kassenbon ab.',
      en: 'At the very bottom there is now a small “POS: OpenEOS · openeos.de”. On printed receipts you switch it off under Printers → Print Workflows → Receipt.',
    },
    text: {
      de: 'Als letzte Zeile steht jetzt klein und unauffällig „Kasse: OpenEOS · openeos.de“: auf gedruckten Belegen an Gäste (Kassenbon, Gegenbeleg, Pfand- und Wertmarkenbeleg, Bewirtungsbeleg), auf dem digitalen Beleg samt PDF und Mail, unter jeder Tischkarte mit QR-Code und am unteren Rand der Kundenanzeige. Der gedruckte Bon gehört deinem Verein: Unter Drucker → Bon-Workflows → Kassenbon schaltest du mit „OpenEOS-Hinweis auf dem Bon drucken“ den Hinweis für alle gedruckten Belege ab. Die Vorschau im Vorlagen-Editor zeigt, ob er gedruckt wird. Küchen- und Bestellbons bleiben ohne Hinweis.',
      en: 'The last line now shows a small, unobtrusive “POS: OpenEOS · openeos.de”: on printed receipts for guests (receipt, refund, deposit and token receipts, hospitality receipt), on the digital receipt including PDF and email, under every table card with a QR code and at the bottom of the customer display. The printed receipt belongs to your club: under Printers → Print Workflows → Receipt you switch the note off for all printed receipts with “Print OpenEOS note on the receipt”. The preview in the template editor shows whether it is printed. Kitchen and order tickets stay without the note.',
    },
  },
  // ---------------------------------------------------------------------
  // Nachschau-Mappe (nach Release 2.0)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'neu',
    titel: {
      de: 'Nachschau-Mappe für die Kassen-Nachschau',
      en: 'Inspection folder for cash register inspections',
    },
    kurz: {
      de: 'Auf der Seite „Cloud-TSE“ hast du alles für eine Kassen-Nachschau auf einen Blick – und als ZIP mit vorausgefüllter Verfahrensdokumentation, DSFinV-K- und TSE-Export.',
      en: 'The “Cloud TSE” page shows everything for a cash register inspection at a glance – and as a ZIP with a prefilled procedural documentation, DSFinV-K and TSE export.',
    },
    text: {
      de: 'Kommt das Finanzamt zur Kassen-Nachschau, zeigst du oben auf der Seite „Cloud-TSE“ die Nachschau-Mappe: Kassen-ID, TSE mit Hersteller, Seriennummer und Zertifizierung, Betriebsstätten, Mitteilungen an das Finanzamt mit Transferticket und Übertragungsprotokoll, Betriebsart mit Verlauf, Ausfälle und Ansprechpartner – auch gut auf dem Tablet. Mit „Mappe herunterladen“ bekommst du für einen Zeitraum ein ZIP mit allem, was die Prüferin braucht: Verfahrensdokumentation, DSFinV-K-Export, TSE-Export, Übertragungsprotokolle, Verlauf der Betriebsart, Ausfallprotokoll, Herstellerbescheinigung (falls es sie für dich gibt) und eine Liste der Prüfsummen. Die Verfahrensdokumentation gibt es auch einzeln als PDF: OpenEOS füllt aus, was es weiß – Verein, Steuernummer, Kassen-ID, TSE, Geräte, Pfand, Trinkgeld, Bedienungen, Wertmarken, Belegausgabe. Was dein Verein selbst festlegt, etwa Verantwortlichkeiten, Kassensturz und Kassenanweisung, bleibt als markiertes Feld zum Ausfüllen. Prüf die Vorlage, ergänze sie und unterschreib sie – sie ist keine Steuerberatung.',
      en: 'When the tax office comes for a cash register inspection, show the inspection folder at the top of the “Cloud TSE” page: register ID, TSE with manufacturer, serial number and certification, business premises, notifications to the tax office with transfer ticket and transmission log, operating mode with history, outages and contact person – also easy to read on a tablet. “Download folder” gives you a ZIP for a period with everything the inspector needs: procedural documentation, DSFinV-K export, TSE export, transmission logs, operating mode history, outage log, manufacturer certificate (if available for you) and a list of checksums. The procedural documentation is also available on its own as a PDF: OpenEOS fills in what it knows – club, tax number, register ID, TSE, devices, deposit, tips, waiters, tokens, receipts. What your club decides itself, such as responsibilities, cash counts and cash register instructions, stays as a marked field to fill in. Check the template, complete and sign it – it is not tax advice.',
    },
  },
  // ---------------------------------------------------------------------
  // Ende von „Alle Funktionen (Bestand)“ (nach Release 2.0)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'verbessert',
    titel: {
      de: 'Betriebsart: der Hinweis „Bestand“ entfällt',
      en: 'Operating mode: the “legacy” notice is gone',
    },
    kurz: {
      de: 'Seit die Cloud-TSE da ist, gelten für alle Organisationen dieselben Regeln. Die Betriebsart „Alle Funktionen (Bestand)“ und ihr Hinweis entfallen.',
      en: 'Now that the Cloud-TSE is here, the same rules apply to every organization. The operating mode “Alle Funktionen (Bestand)” (all features, legacy) and its notice are gone.',
    },
    text: {
      de: 'Organisationen, die es schon vor den Betriebsarten gab, liefen bisher als „Alle Funktionen (Bestand)“. Das ist vorbei: Deine Organisation bleibt in „Alle Funktionen“, der Hinweis im Dashboard und in den Einstellungen entfällt, und es gelten die normalen Regeln. In Deutschland nimmst du Bargeld mit der Cloud-TSE an – nimm sie beim Kauf einer Veranstaltung mit „Ja“ dazu. Ist für deine Organisation noch kein Land hinterlegt, fragt OpenEOS eine Admin-Person beim nächsten Anmelden einmal danach. Betreibst du OpenEOS selbst: Lies vor dem Update den Upgrade-Hinweis in der Doku („Gehostet oder selbst betreiben“) – Bargeld ohne TSE geht in Deutschland danach nur noch, wenn du es bewusst freigibst.',
      en: 'Organizations that existed before the operating modes ran as “Alle Funktionen (Bestand)” (all features, legacy) until now. That is over: your organization stays in “Alle Funktionen”, the notice on the dashboard and in the settings is gone, and the normal rules apply. In Germany you take cash with the Cloud-TSE – add it with “Ja” when you buy an event. If no country is set for your organization yet, OpenEOS asks an admin once at the next sign-in. If you run OpenEOS yourself: read the upgrade note in the docs (“Hosted or self-hosted”) before updating – in Germany, cash without a TSE then only works if you explicitly allow it.',
    },
  },
  // ---------------------------------------------------------------------
  // Benachrichtigungen an einem Ort (nach Release 2.0)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'verbessert',
    titel: {
      de: 'Benachrichtigungen an einem Ort',
      en: 'Notifications in one place',
    },
    kurz: {
      de: 'Erinnerungen zu Veranstaltungen und Newsletter stellst du jetzt gemeinsam unter Einstellungen → Benachrichtigungen ein – jede Mail einzeln, nur für dich.',
      en: 'Event reminders and the newsletter now live together under Settings → Notifications – every email separately, just for you.',
    },
    text: {
      de: 'Bisher waren die Mails von OpenEOS auf drei Stellen verteilt: der Newsletter unter „Konto“, ein Schalter „E-Mail-Benachrichtigungen“ unter „Einstellungen“ und die Erinnerungen zu Veranstaltungen zusätzlich für die ganze Organisation. Jetzt gibt es dafür einen eigenen Reiter „Benachrichtigungen“ in deinen persönlichen Einstellungen. Dort schaltest du jede Erinnerung einzeln: die Checkliste eine Woche vorher, die Erinnerung am Vortag, den Rückblick nach dem Fest und – bei OpenEOS in der Cloud – den Hinweis „noch nicht freigeschaltet“. Das gilt nur für dich; die anderen Admins deiner Organisation entscheiden selbst. Was du oder deine Organisation vorher abgeschaltet hattet, bleibt aus. Darunter wählst du die Newsletter-Themen. Mails zu Abrechnung, Sicherheit, TSE und Rechtstexten bekommst du weiterhin immer. Der Reiter „Benachrichtigungen“ unter Organisation entfällt, ebenso der Schalter für Push-Benachrichtigungen, der nie etwas bewirkt hat.',
      en: 'Until now, emails from OpenEOS were spread over three places: the newsletter under “Account”, an “Email notifications” switch under “Preferences” and event reminders also for the whole organization. Now there is one “Notifications” tab in your personal settings. There you switch every reminder separately: the checklist a week before, the reminder the day before, the review after the event and – with OpenEOS in the cloud – the “not unlocked yet” notice. This applies only to you; the other admins of your organization decide for themselves. Whatever you or your organization had switched off stays off. Below you choose your newsletter topics. Emails about billing, security, the TSE and legal texts always arrive. The “Notifications” tab under Organization is gone, as is the push notification switch, which never did anything.',
    },
  },
  // ---------------------------------------------------------------------
  // Cloud-TSE mit eigenem Menuepunkt (nach Release 2.0)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'verbessert',
    titel: {
      de: 'Cloud-TSE mit eigenem Menüpunkt',
      en: 'Cloud-TSE has its own menu item',
    },
    kurz: {
      de: 'Die Cloud-TSE findest du jetzt direkt in der Seitenleiste unter „Cloud-TSE“ statt im Katalog der Integrationen.',
      en: 'You now find the Cloud-TSE directly in the sidebar under “Cloud TSE” instead of in the integrations catalog.',
    },
    text: {
      de: 'Die Cloud-TSE ist keine Integration zum Einschalten mehr: Sie kommt mit dem Kauf einer Veranstaltung („Mit Cloud-TSE“ im Bezahldialog). Deshalb steht sie nicht mehr im Katalog unter „Integrationen“, sondern hat einen eigenen Eintrag „Cloud-TSE“ in der Seitenleiste, gleich neben „Rechtliches“. Dort siehst du wie bisher Status und Seriennummer, die Checkliste der Voraussetzungen, die Kassen-Nachschau mit DSFinV-K- und TSE-Export, das Archiv der Exporte und die Gefahrenzone zum Deaktivieren. Der Eintrag erscheint für Admins von Organisationen in Deutschland in der Betriebsart „Alle Funktionen“ – und überall dort, wo es schon einmal eine TSE gab, damit die Exporte erreichbar bleiben. Alte Links auf die frühere Seite führen automatisch zur neuen.',
      en: 'The Cloud-TSE is no longer an integration you switch on: it comes with buying an event (“Mit Cloud-TSE” in the payment dialog). That is why it is no longer listed in the catalog under “Integrations” but has its own “Cloud TSE” item in the sidebar, right next to “Legal”. As before, it shows status and serial number, the checklist of requirements, the cash inspection with DSFinV-K and TSE export, the export archive and the danger zone for deactivation. The item appears for admins of organizations in Germany in the “All features” operating mode – and wherever there has been a TSE before, so the exports stay reachable. Old links to the previous page lead to the new one automatically.',
    },
  },
  // ---------------------------------------------------------------------
  // Veranstaltung anlegen: Festort, fester Verkaufsstart (nach Release 2.0)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'verbessert',
    titel: {
      de: 'Veranstaltung anlegen: Festort gleich mit angeben, Verkaufsstart fest',
      en: 'Creating an event: enter the venue right away, fixed sales start',
    },
    kurz: {
      de: 'Den Festort fragt OpenEOS jetzt schon beim Anlegen einer Veranstaltung. Der echte Verkauf beginnt immer am Vorabend, 12 Stunden vor dem ersten Tag.',
      en: 'OpenEOS now asks for the venue when you create an event. Real sales always start the evening before, 12 hours before the first day.',
    },
    text: {
      de: 'Findet dein Fest nicht an der Vereinsanschrift statt, gibst du den Festort jetzt schon beim Anlegen der Veranstaltung an – nicht erst beim Bearbeiten. Er gilt als Betriebsstätte für die Mitteilung ans Finanzamt; übernimmst du eine Veranstaltung als Vorlage, ist ihr Festort schon eingetragen. Das Feld „Echter Verkauf beginnt vorher“ gibt es nicht mehr: Der echte Verkauf beginnt immer 12 Stunden vor dem ersten Veranstaltungstag, bei einem Fest am 16. also am 15. um 18 Uhr. Bis dahin läuft die Kasse im Testbetrieb, zum Verkaufsstart werden die Testbestellungen gelöscht. Mit Cloud-TSE beginnt der Verkauf wie bisher frühestens am Monatsersten um 0 Uhr.',
      en: 'If your event does not take place at the club’s address, you now enter the venue when you create the event – not only when editing it. It is the business premises for the tax office notification; if you use an event as a template, its venue is already filled in. The field “Real sales start earlier” is gone: real sales always start 12 hours before the first event day, so for an event on the 16th at 18:00 on the 15th. Until then the till runs in test operation; the test orders are deleted when sales start. With Cloud-TSE, sales still start no earlier than midnight on the 1st of the month.',
    },
  },
  // ---------------------------------------------------------------------
  // Newsletter-Themen (nach Release 2.0)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-19',
    art: 'verbessert',
    titel: {
      de: 'Newsletter: du wählst die Themen',
      en: 'Newsletter: you choose the topics',
    },
    kurz: {
      de: 'Statt eines Schalters wählst du jetzt einzeln: neue Funktionen, Tipps & Ratgeber, Saison-Erinnerungen. Alles freiwillig, jederzeit abbestellbar.',
      en: 'Instead of one switch you now pick separately: new features, tips & guides, seasonal reminders. All optional, unsubscribe any time.',
    },
    text: {
      de: 'Unter Einstellungen → Benachrichtigungen wählst du jetzt einzeln, welche E-Mails von uns du bekommen möchtest: „Neue Funktionen & Releases“, „Tipps & Ratgeber“ (neue Ratgeber-Artikel und Anleitungen) und „Saison-Erinnerungen“ (etwa vor der Festsaison oder zum Jahresende). Nichts davon ist vorausgewählt. Hattest du bisher „Neuigkeiten zu OpenEOS“ angehakt, gilt das weiter für „Neue Funktionen & Releases“ – für die anderen Themen fragen wir dich nicht automatisch mit an. Hast du dich noch nie entschieden, fragen wir einmal freundlich auf dem Dashboard; „Nicht jetzt“ reicht, dann kommt der Hinweis nicht wieder. Jede Mail hat einen Abmeldelink, mit dem du einzelne Themen oder alles abbestellst. Pflichtmitteilungen zu deinem Konto, zur Abrechnung, zur Sicherheit, zur TSE und zu Änderungen der Rechtstexte sind kein Newsletter und kommen weiterhin. Ohne Konto kannst du dich auf openeos.de/newsletter anmelden; dort bestätigst du die Anmeldung per Link aus einer E-Mail.',
      en: 'Under Settings → Notifications you now choose separately which emails from us you want: “New features & releases”, “Tips & guides” (new guide articles and how-tos) and “Seasonal reminders” (e.g. before the festival season or at year end). None of them is preselected. If you had ticked “OpenEOS news” before, that still counts for “New features & releases” – we do not sign you up for the other topics automatically. If you never decided, we ask once on the dashboard; “Not now” is enough and the hint will not come back. Every email has an unsubscribe link for single topics or everything. Mandatory messages about your account, billing, security, the TSE and changes to the legal texts are not a newsletter and keep coming. Without an account you can sign up at openeos.de/newsletter; you confirm the signup via a link in an email.',
    },
  },
  // ---------------------------------------------------------------------
  // Release 2.0 (2026-12-18)
  // ---------------------------------------------------------------------
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Die Cloud-TSE ist da: Bargeld in Deutschland',
      en: 'The Cloud-TSE is here: cash in Germany',
    },
    kurz: {
      de: 'Nimm beim Kauf einer Veranstaltung die Cloud-TSE dazu – dann kassierst du in Deutschland auch bar, ohne Hardware und ohne Aufpreis.',
      en: 'Add the Cloud-TSE when you buy an event – then you can take cash in Germany too, without hardware and at no extra charge.',
    },
    text: {
      de: 'Ab sofort gibt es die zertifizierte Cloud-TSE, die eine Kasse für Bargeld in Deutschland braucht. Du brauchst keine Hardware: Alle Geräte deiner Organisation sind Eingabegeräte einer gemeinsamen Kasse. Beim Kauf einer Veranstaltung in „Alle Funktionen“ fragt der Bezahldialog „Mit Cloud-TSE (Bargeld rechtssicher)?“. Mit „Ja“ richtet OpenEOS die TSE rechtzeitig vor dem Verkaufsstart selbst ein; ab dann nehmen deine Kassen Bargeld an, signieren jeden Vorgang und drucken die TSE-Angaben mit QR-Code auf den Bon. Wertmarken und die abgesicherte Kellnerabrechnung gehen damit auch. Die TSE läuft für den Monat deiner Veranstaltung und wird danach abgemeldet; steht deine nächste bezahlte Veranstaltung in den nächsten drei Monaten an, bleibt sie einfach aktiv. Stornierst du die Freischaltung und braucht keine andere Veranstaltung die TSE, meldet OpenEOS sie gleich wieder ab. Die Cloud-TSE ist im Preis der Veranstaltung enthalten. Du brauchst dafür die Steuernummer deines Vereins (die USt-IdNr. ersetzt sie nicht); fehlt sie, fragt der Bezahldialog danach. Im Testmodus wird als Training signiert, und auf der Seite „Cloud-TSE“ findest du Vorgänge, Exporte und den DSFinV-K-Export für die Kassen-Nachschau.',
      en: 'The certified Cloud-TSE that a till needs for cash in Germany is now available. You need no hardware: all devices of your organization are input devices of one shared till. When you buy an event in “Alle Funktionen” (all features), the payment dialog asks “Mit Cloud-TSE (Bargeld rechtssicher)?” (with Cloud-TSE?). With “Ja” OpenEOS sets up the TSE on its own in time before sales start; from then on your tills accept cash, sign every transaction and print the TSE details with a QR code on the receipt. Tokens and secured server settlements work with it too. The TSE runs for the month of your event and is deregistered afterwards; if your next paid event is within the next three months, it simply stays active. If you cancel the activation and no other event needs the TSE, OpenEOS deregisters it right away. The Cloud-TSE is included in the event price. You need your club’s tax number (the VAT ID does not replace it); if it is missing, the payment dialog asks for it. In test mode transactions are signed as training, and the “Cloud-TSE” page shows transactions, exports and the DSFinV-K export for a cash inspection.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Monatsdeckel: höchstens 149 € im Monat',
      en: 'Monthly cap: at most €149 per month',
    },
    kurz: {
      de: 'Weihnachtsmarkt, Biergarten oder jedes Wochenende ein Fest: Mehr als 149 € im Kalendermonat zahlt deine Organisation nie – Cloud-TSE inklusive.',
      en: 'Christmas market, beer garden or a party every weekend: your organization never pays more than €149 per calendar month – Cloud-TSE included.',
    },
    text: {
      de: 'Es bleibt bei 25 € pro Veranstaltungstag, aber je Organisation und Kalendermonat zahlst du höchstens 149 € – für alle Veranstaltungen zusammen. Ab dem siebten Tag im Monat kostet also jeder weitere Tag nichts mehr. Jeder Tag zählt in dem Monat, in dem er liegt; die Nacht bis 6 Uhr gehört zum Vortag. Ein Fest vom 30. Dezember bis 2. Januar sind also 2 Tage im Dezember und 2 im Januar. Hast du im Monat schon etwas bezahlt, rechnet der Bezahldialog das an und zeigt dir die Aufteilung je Monat; ist der Monat schon voll bezahlt, schaltest du die nächste Veranstaltung ohne Zahlung frei („Im Monatsdeckel enthalten“). Der Starterbonus kommt auf den gedeckelten Betrag. Stornierst du innerhalb der Frist, bekommst du anteilig zurück: so viel, wie dein Monatsbetrag ohne die Veranstaltung sinkt – der Dialog zeigt dir den Betrag vorher.',
      en: 'It is still €25 per event day, but per organization and calendar month you pay at most €149 – for all events together. From the seventh day in a month, every further day costs nothing. Each day counts in the month it falls in; the night until 6:00 belongs to the day before. An event from 30 December to 2 January is therefore 2 days in December and 2 in January. If you already paid for something in that month, the payment dialog takes it into account and shows the split per month; if the month is already fully paid, you unlock the next event without payment (“covered by the monthly cap”). The starter bonus applies to the capped amount. If you cancel within the deadline, you get a proportional refund: the amount by which your monthly total drops without the event – the dialog shows it beforehand.',
    },
  },
  // KASSENMELDUNG: Text gilt nur, wenn die Kassenmeldung in Produktion an
  // ist (KASSENMELDUNG_PLUGIN_URL/_SECRET gesetzt, ELSTER_MODE=production).
  // Bleibt sie zum Release aus, diesen Eintrag vor der Promotion durch den
  // Alternativtext in server-ops/RELEASE-2.0.md ersetzen oder entfernen.
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Kassenmeldung ans Finanzamt: wir melden für dich',
      en: 'Notifying the tax office: we do it for you',
    },
    kurz: {
      de: 'Mit Cloud-TSE übermittelt LUXCODE by Lukas Lukic-Spitznagel (Betreiber von OpenEOS) die Mitteilung über deine Kasse (§ 146a Abs. 4 AO) in deinem Auftrag über ELSTER ans Finanzamt – mit Transferticket als Nachweis.',
      en: 'With the Cloud-TSE, LUXCODE by Lukas Lukic-Spitznagel (operator of OpenEOS) submits the notification about your till (§ 146a (4) AO) to the tax office via ELSTER on your behalf – with a transfer ticket as proof.',
    },
    text: {
      de: 'Wer eine Kasse mit TSE einsetzt, muss das dem Finanzamt mitteilen – je Betriebsstätte, mit Anmeldung, Änderungen und Abmeldung. Das übernimmt jetzt LUXCODE by Lukas Lukic-Spitznagel, der Betreiber von OpenEOS, in deinem Auftrag über die offizielle ELSTER-Schnittstelle, ohne Zusatzkosten. Beim ersten Kauf mit Cloud-TSE erteilst du dafür mit einem Häkchen den Auftrag, trägst Steuernummer, Bundesland und, falls das Fest woanders stattfindet, den Festort ein, wählst die Rechtsform deines Vereins und bestätigst einmal die Datenschutz-Hinweise der Steuerverwaltung. Fehlt später doch etwas, erinnern wir dich im Dashboard und per Mail. Danach meldet OpenEOS deine Kasse, sobald sie mit der Cloud-TSE in Betrieb geht, schickt Korrekturen, wenn sich etwas ändert, und meldet sie ab, wenn du sie nicht mehr nutzt. Auf derselben Seite siehst du, was gemeldet wird, den Stand jeder Mitteilung mit Transferticket und Finanzamt und lädst das Übertragungsprotokoll als PDF für deine Unterlagen herunter. Den Auftrag kannst du unter Einstellungen → Organisation → Steuerangaben jederzeit widerrufen; dann meldest du selbst in Mein ELSTER.',
      en: 'Anyone using a till with a TSE has to notify the tax office – per establishment, with registration, changes and deregistration. LUXCODE by Lukas Lukic-Spitznagel, the operator of OpenEOS, now does this on your behalf through the official ELSTER interface, at no extra cost. On your first purchase with the Cloud-TSE you give the mandate with a tick, enter your tax number, federal state and, if the event takes place elsewhere, the venue, choose your club’s legal form and confirm the tax authority’s privacy notices once. If something is still missing later, we remind you on the dashboard and by email. OpenEOS then registers your till as soon as it goes live with the Cloud-TSE, sends corrections when something changes and deregisters it when you stop using it. The same page shows what is reported, the status of every notification with transfer ticket and tax office, and lets you download the transmission protocol as a PDF for your records. You can revoke the mandate at any time under Settings → Organization → Tax details; then you notify the tax office yourself in Mein ELSTER.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Ein QR-Code für jeden Tisch',
      en: 'A QR code for every table',
    },
    kurz: {
      de: 'Jeder Tisch bekommt seinen eigenen QR-Code. Gäste scannen ihn und bestellen direkt an ihren Tisch – ohne Tischnummer abzutippen.',
      en: 'Every table gets its own QR code. Guests scan it and order straight to their table – without typing a table number.',
    },
    text: {
      de: 'Unter „Tische“ → „QR-Codes“ erstellst du die Codes für einzelne oder alle Tische und druckst sie als Tischkarten (A4, vier pro Seite). Scannt ein Gast den Code, öffnet sich der Shop deiner Veranstaltung mit seinem Tisch – fest eingestellt und geprüft. Die Bestellung kommt als „QR-Bestellung“ an, die Tischnummer steht auf dem Bon. Unter „Drucker“ → „Bon-Workflows“ kannst du Bestellungen aus Shop und QR-Codes auf einen eigenen Drucker schicken, und pro Veranstaltung legst du mit „An den Tisch“ fest, ob der Shop an den Tisch liefert.',
      en: 'Under “Tables” → “QR codes” you create codes for single or all tables and print them as table cards (A4, four per page). When a guest scans a code, your event’s shop opens with their table set and checked. The order arrives as a “QR order” and the table number is on the ticket. Under “Printers” → “Receipt workflows” you can send shop and QR orders to a printer of their own, and per event the “To the table” switch decides whether the shop delivers to tables.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Demo-Veranstaltung mit Beispieldaten',
      en: 'Demo event with sample data',
    },
    kurz: {
      de: 'Mit einem Klick bekommst du ein fertiges Sommerfest mit Karte, Tischen, Bedienungen und Testbestellungen zum Ausprobieren.',
      en: 'With one click you get a ready-made summer party with menu, tables, servers and test orders to try things out.',
    },
    text: {
      de: 'Neu angemeldet und erst mal schauen? Mit „Mit Beispieldaten ausprobieren“ legt OpenEOS die Demo-Veranstaltung „Sommerfest Musterverein“ an: Kategorien und Produkte mit Optionen, Becherpfand, eine Küchenstation, zehn Tische, zwei Bedienungen mit PIN, einen Helferplan und Testbestellungen der letzten Stunden. Eine Anleitung führt dich in sechs Schritten durch Kasse, Küchenanzeige, Bestellen per Handy, Tische, Helferplan und Statistik. Die Demo läuft im Testmodus – kein echtes Geld, keine TSE, nichts zählt in Umsatz oder Abrechnung. Läuft gerade eine echte Veranstaltung, bleibt die Demo pausiert. Gefällt dir die Karte, übernimmst du sie als Vorlage; nach 30 Tagen wird die Demo automatisch gelöscht.',
      en: 'Just signed up and want to look around first? “Mit Beispieldaten ausprobieren” (try with sample data) creates the demo event “Sommerfest Musterverein”: categories and products with options, cup deposit, a kitchen station, ten tables, two servers with PINs, a helper plan and test orders from the last few hours. A guide takes you through the till, kitchen display, ordering by phone, tables, helper plan and statistics in six steps. The demo runs in test mode – no real money, no TSE, nothing counts in revenue or settlements. If a real event is running, the demo stays paused. If you like the menu, use it as a template; the demo is deleted automatically after 30 days.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Karte übernehmen, Veranstaltung duplizieren, Produkte als CSV',
      en: 'Reuse a menu, duplicate events, products as CSV',
    },
    kurz: {
      de: 'Neue Veranstaltungen übernehmen Karte, Kategorien und Standorte aus einer früheren, „Veranstaltung duplizieren“ kopiert fast alles, und Produkte exportierst du als CSV.',
      en: 'New events take over menu, categories and stations from an earlier one, “Duplicate event” copies almost everything, and you export products as CSV.',
    },
    text: {
      de: 'Beim Anlegen einer Veranstaltung wählst du unter „Übernehmen aus“ eine frühere Veranstaltung, und Karte, Kategorien und Standorte sind sofort da. Auf der Produktseite holst du mit „Aus Veranstaltung übernehmen“ gezielt einzelne Produkte; was es schon gibt, wird übersprungen. „Veranstaltung duplizieren“ im Menü einer Veranstaltung kopiert Karte, Einstellungen, Schichtpläne als Entwurf sowie Bedienungen (mit neuen PINs) und Wertmarken, die nur für diese Veranstaltung gelten. Freischaltung, TSE, Bestellungen und Abrechnungen bleiben bei der alten. Mit „Als CSV exportieren“ bekommst du deine Produkte als Tabelle, die der Import wieder einliest – jetzt mit Steuersatz, Aufpreisen und Optionsgruppen. Zum Übernehmen reicht das Recht „Produkte“.',
      en: 'When you create an event, pick an earlier one under “Übernehmen aus” (take over from), and menu, categories and stations are there right away. On the products page, “Aus Veranstaltung übernehmen” (take over from event) fetches selected products; existing ones are skipped. “Veranstaltung duplizieren” (duplicate event) in an event’s menu copies menu, settings, shift plans as drafts as well as servers (with new PINs) and tokens that only apply to this event. Activation, TSE, orders and settlements stay with the old one. “Als CSV exportieren” (export as CSV) gives you your products as a spreadsheet that the import reads back – now with VAT rate, surcharges and option groups. The “Products” permission is enough to take over a menu.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'neu',
    titel: {
      de: 'Testzahlung im Shop',
      en: 'Test payment in the shop',
    },
    kurz: {
      de: 'Im Testmodus schließen Gäste eine Shop-Bestellung mit einer Testzahlung ab – ganz ohne SumUp.',
      en: 'In test mode guests complete a shop order with a test payment – no SumUp needed.',
    },
    text: {
      de: 'Solange deine Veranstaltung im Testmodus ist, bezahlt man im Online-Shop mit einer Testzahlung statt über SumUp. So probierst du den ganzen Ablauf aus: Bestellung, Küchenbon, Anzeige an der Station und Bestätigungsseite. Die Bestellung ist eine Testbestellung, zählt zum Testlimit und wird beim Verkaufsstart gelöscht; signiert wird nichts, und eine Bestätigungsmail gibt es nicht. Bei echten Veranstaltungen ist die Testzahlung gesperrt. Shop-Bestellungen behalten außerdem abgewählte Zutaten („ohne Zwiebeln“), sodass Küchenbon und Anzeige sie zeigen.',
      en: 'While your event is in test mode, the online shop takes a test payment instead of SumUp. This lets you try the whole flow: order, kitchen ticket, station display and confirmation page. The order is a test order, counts towards the test limit and is deleted when sales start; nothing is signed and no confirmation e-mail is sent. For live events the test payment is blocked. Shop orders now also keep removed ingredients (“ohne Zwiebeln”, without onions), so kitchen tickets and displays show them.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: '52 neue Produktbilder',
      en: '52 new product pictures',
    },
    kurz: {
      de: 'Kaffee, Kuchen, Aperol, Brezel, Flammkuchen und viele mehr – dazu Klassiker aus der Schweiz und aus Österreich.',
      en: 'Coffee, cake, Aperol, pretzel, tarte flambée and many more – plus classics from Switzerland and Austria.',
    },
    text: {
      de: 'Für deine Produkte gibt es jetzt 99 Bilder statt 47. Neu sind unter anderem Kaffee, Tee, Kuchen, Torte, Waffel, Aperol Spritz, Hugo, Sekt, Weizenbier, Maß, Longdrink, Glühwein, Kinderpunsch, Brezel, Laugenstange, Flammkuchen, Pizza, Hot Dog, Leberkäsweck, Fischbrötchen, Steckerlfisch, Eis, Popcorn, Zuckerwatte und ein Pfandbecher. Dazu kommen Klassiker aus der Schweiz (Raclette, Cervelat, St. Galler Bratwurst, Rösti, Älplermagronen, Chässchnitte) und aus Österreich (Käsekrainer, Bosna, Langos, Kaiserschmarrn, Schnitzelsemmel, Apfelstrudel, Germknödel, Hollerspritzer, Most). Die automatischen Bildvorschläge erkennen jetzt auch Namen wie Glace, Panaché, G’spritzter oder Leberkässemmel.',
      en: 'There are now 99 pictures for your products instead of 47. New ones include coffee, tea, cake, gateau, waffle, Aperol Spritz, Hugo, sparkling wine, wheat beer, a litre stein, long drink, mulled wine, children’s punch, pretzel, pretzel stick, tarte flambée, pizza, hot dog, Leberkäse roll, fish roll, grilled fish on a stick, ice cream, popcorn, candy floss and a deposit cup. Plus classics from Switzerland (raclette, cervelat, St. Gallen sausage, rösti, Älplermagronen, Chässchnitte) and Austria (Käsekrainer, Bosna, lángos, Kaiserschmarrn, schnitzel roll, apple strudel, Germknödel, elderflower spritzer, cider). Automatic picture suggestions now also recognise names like Glace, Panaché, G’spritzter or Leberkässemmel.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Warnung, wenn Bons nicht gedruckt werden',
      en: 'Warning when tickets are not printed',
    },
    kurz: {
      de: 'Kasse und Verwaltung zeigen, wenn ein Drucker offline ist oder Bons warten; wartende Bons kommen automatisch, sobald der Drucker wieder läuft.',
      en: 'Till and admin show when a printer is offline or tickets are waiting; waiting tickets print automatically once the printer is back.',
    },
    text: {
      de: 'Kommt ein Bon nicht aus dem Drucker, merkst du es jetzt sofort. An der Kasse steht zum Beispiel „2 Bons warten“ oder „Kein Druck auf Theke“; ein Tipp darauf öffnet den Verlauf, wo du Bons nachdruckst. In der Verwaltung sagt die Warnung, woran es liegt: Drucker-Agent nicht verbunden, Drucker nicht erreichbar oder Bons noch nicht gedruckt – mit Link zu den Druckern. Wartende Bons schickt OpenEOS automatisch erneut, sobald alles wieder läuft. Mit dem Drucker-Agenten ab Version 0.3 wird jeder Bon dabei nur einmal gedruckt.',
      en: 'If a ticket does not come out of the printer, you now notice right away. The till shows e.g. “2 Bons warten” (2 tickets waiting) or “Kein Druck auf Theke” (no printing at the bar); tapping it opens the history, where you reprint tickets. In the admin area the warning says what is wrong: printer agent not connected, printer not reachable or tickets not printed yet – with a link to the printers. OpenEOS resends waiting tickets automatically once everything works again. With the printer agent from version 0.3 every ticket is printed only once.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Steuersätze für Österreich, Schweiz, Niederlande und weitere Länder',
      en: 'VAT rates for Austria, Switzerland, the Netherlands and more',
    },
    kurz: {
      de: 'Organisationen außerhalb Deutschlands wählen jetzt die Steuersätze ihres Landes – auch für Pfand, Import und Servicegebühr.',
      en: 'Organizations outside Germany now choose their country’s VAT rates – also for deposits, import and the service fee.',
    },
    text: {
      de: 'Bisher kannte OpenEOS nur die deutschen Steuersätze; in anderen Ländern blieb nur 0 %. Jetzt gibt es die Normal- und ermäßigten Sätze für Österreich, die Schweiz, die Niederlande, Belgien, Frankreich, Italien, Spanien, Luxemburg, Dänemark, Schweden, Finnland, Polen, Tschechien, die Slowakei, Slowenien, Ungarn, Bulgarien, Estland und Litauen. Pfand, CSV- und Speisekarten-Import, die Demo und die Servicegebühr im Shop richten sich nach dem Land deiner Organisation. Steuerbefreite Organisationen außerhalb Deutschlands bekommen auf dem Bon einen neutralen Hinweis statt § 19 UStG, und die Kleinunternehmer-Warnung erscheint nur noch in Deutschland.',
      en: 'So far OpenEOS only knew the German VAT rates; other countries were left with 0 %. Now there are standard and reduced rates for Austria, Switzerland, the Netherlands, Belgium, France, Italy, Spain, Luxembourg, Denmark, Sweden, Finland, Poland, Czechia, Slovakia, Slovenia, Hungary, Bulgaria, Estonia and Lithuania. Deposits, CSV and menu import, the demo and the shop service fee follow your organization’s country. VAT-exempt organizations outside Germany get a neutral note on the receipt instead of § 19 UStG, and the small-business warning only appears in Germany.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Übersichtlichere Seitenleiste',
      en: 'Clearer sidebar',
    },
    kurz: {
      de: 'Die Seitenleiste ist in „Veranstaltung“, „Kasse & Geräte“, „Bezahlen“ und „Organisation“ gegliedert; am PC klappst du Gruppen ein.',
      en: 'The sidebar is grouped into “Veranstaltung”, “Kasse & Geräte”, “Bezahlen” and “Organisation”; on a computer you can collapse groups.',
    },
    text: {
      de: 'Die Einträge der Seitenleiste stehen jetzt in vier Gruppen: „Veranstaltung“, „Kasse & Geräte“, „Bezahlen“ und „Organisation“. Am PC klappst du Gruppen ein, die du gerade nicht brauchst. Die Stationskarten in der Küchenanzeige zeigen außerdem die gewählten Optionen, und der „Fertig“-Knopf rutscht auf schmalen Karten unter Name und Optionen.',
      en: 'The sidebar entries are now in four groups: “Veranstaltung” (event), “Kasse & Geräte” (till & devices), “Bezahlen” (payments) and “Organisation” (organization). On a computer you collapse groups you do not need right now. Station cards in the kitchen display also show the selected options, and the “done” button moves below name and options on narrow cards.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Eigene Installation: Bargeld nur mit TSE, Dauerbetrieb',
      en: 'Self-hosted: cash only with a TSE, permanent operation',
    },
    kurz: {
      de: 'Betreibst du OpenEOS selbst, nehmen neue Organisationen in Deutschland ohne TSE kein Bargeld an; dazu gibt es den Dauerbetrieb für Vereinsheim und Kiosk.',
      en: 'If you run OpenEOS yourself, new organizations in Germany take no cash without a TSE; plus there is permanent operation for club houses and kiosks.',
    },
    text: {
      de: 'Das betrifft nur eigene Installationen, nicht app.openeos.de. Neue Organisationen starten dort wie bei uns in „Alle Funktionen“: Karte, online und Testzahlungen gehen sofort, Bargeld in Deutschland aber erst mit einer TSE. Die Cloud-TSE von OpenEOS gibt es nur in der gehosteten Version; wer selbst betreibt, bindet eine eigene TSE an. Wer bewusst ohne TSE bar kassieren will, setzt ALLOW_CASH_WITHOUT_TSE=true – dann zeigt die App dauerhaft einen Warnhinweis, denn das verstößt gegen § 146a AO, und die Verantwortung liegt beim Betreiber. Bestehende Organisationen behalten ihre Einstellungen. Neu ist außerdem der Dauerbetrieb: eine Veranstaltung ohne Enddatum für Vereinsheim, Kiosk oder Kantine, die jeden Tag verkauft, mit Geschäftstagen und Kassenabschlüssen wie gewohnt.',
      en: 'This only affects self-hosted installations, not app.openeos.de. New organizations there start in “Alle Funktionen” (all features) like ours: card, online and test payments work right away, but cash in Germany only with a TSE. The OpenEOS Cloud-TSE is only part of the hosted version; if you host yourself, connect your own TSE. Anyone who deliberately wants to take cash without a TSE sets ALLOW_CASH_WITHOUT_TSE=true – the app then shows a permanent warning, because this violates § 146a AO and the operator is responsible. Existing organizations keep their settings. Also new: permanent operation – an event without an end date for a club house, kiosk or canteen that sells every day, with business days and cash point closings as usual.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'behoben',
    titel: {
      de: 'Aufpreise bei geänderter Menge, „ohne“ im DSFinV-K-Export',
      en: 'Surcharges on changed quantities, “ohne” in the DSFinV-K export',
    },
    kurz: {
      de: 'Änderst du die Menge einer Position mit Aufpreis, zählt der Aufpreis wieder je Stück; abgewählte Zutaten stehen im Export als „ohne …“.',
      en: 'If you change the quantity of an item with a surcharge, the surcharge counts per unit again; removed ingredients appear as “ohne …” in the export.',
    },
    text: {
      de: 'Wer die Menge einer Position mit Aufpreis nachträglich geändert hat, bekam den Aufpreis nur einmal statt je Stück berechnet – aus 3 × Bier 0,5 l wurden 13,50 € statt 16,50 €. Das ist behoben. Abgewählte Zutaten standen im DSFinV-K-Export wie eine Zutat („Zutaten: Zitrone“); jetzt steht dort „ohne Zitrone“, wie auf dem Küchenbon. Die Meldungen zu Steuernummer und SumUp-Testmodus sind klarer, und das Namensfeld einer Optionsgruppe hat neben der Typ-Auswahl wieder genug Platz.',
      en: 'If you changed the quantity of an item with a surcharge afterwards, the surcharge was charged once instead of per unit – 3 × beer 0.5 l came to 13.50 € instead of 16.50 €. This is fixed. Removed ingredients appeared in the DSFinV-K export like an added ingredient (“Zutaten: Zitrone”); now it says “ohne Zitrone” (without lemon), as on the kitchen ticket. The messages about the tax number and SumUp test mode are clearer, and the name field of an option group has enough room next to the type select again.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Cloud-TSE: verständliche Meldungen, nur wenn du sie gewählt hast',
      en: 'Cloud-TSE: clear messages, only when you chose it',
    },
    kurz: {
      de: 'Klappt das Anlegen der TSE gerade nicht, siehst du eine verständliche Meldung, und wir kümmern uns darum. Eine TSE gibt es nur noch für Veranstaltungen, die du mit Cloud-TSE gekauft hast.',
      en: 'If the TSE can’t be set up right now, you see a clear message and we take care of it. A TSE is only set up for events you bought with the Cloud-TSE.',
    },
    text: {
      de: 'Kann die TSE gerade nicht angelegt werden, siehst du statt eines technischen Fehlers eine verständliche Meldung – wir werden automatisch informiert und kümmern uns darum. Eine TSE legen wir nur noch für Veranstaltungen an, die du mit Cloud-TSE gekauft hast; ein Kauf „ohne Cloud-TSE“ legt keine an und hält auch keine über das Monatsende aktiv. Stornierst du eine Veranstaltung kostenlos, für die die Cloud-TSE automatisch eingeschaltet wurde, schalten wir sie wieder aus, solange keine andere Veranstaltung mit Cloud-TSE ansteht. Die Hinweise auf der TSE-Seite sagen jetzt genau, wann die TSE kommt: 12 Stunden vor Verkaufsbeginn.',
      en: 'If the TSE can’t be set up right now, you see a clear message instead of a technical error – we are notified automatically and take care of it. A TSE is only set up for events you bought with the Cloud-TSE; a purchase “without Cloud-TSE” creates none and doesn’t keep one active past month end. If you cancel an event for free that switched the Cloud-TSE on automatically, we switch it off again as long as no other event with Cloud-TSE is coming up. The hints on the TSE page now say exactly when the TSE arrives: 12 hours before sales start.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Belege mit Anschrift deines Vereins',
      en: 'Receipts with your club’s address',
    },
    kurz: {
      de: 'Bon, digitaler Beleg und PDF zeigen jetzt die Anschrift aus deinen Stammdaten – wie es die Kassensicherungsverordnung verlangt.',
      en: 'Printed, digital and PDF receipts now show the address from your master data, as the German cash register rules require.',
    },
    text: {
      de: 'Bon, digitaler Beleg und PDF nehmen Name und Anschrift jetzt aus deinen Stammdaten (§ 6 KassenSichV). Weicht der offizielle Name vom Anzeigenamen ab, steht er zusätzlich darauf. Eigene Bon-Vorlagen ohne Anschrift bekommen sie automatisch, im Vorlagen-Designer gibt es dafür das neue Feld „Offizieller Name“. Außerdem: Läuft gerade eine Veranstaltung mit Cloud-TSE, fragt das Deaktivieren der TSE noch einmal ausdrücklich nach, weil dann sofort kein Bargeld mehr geht. Der Export-Knopf heißt jetzt „TSE-Export (ZIP mit TAR)“, und die Kassenmeldung wird nach einem Fehler nur noch erneut gesendet, wenn sich deine Angaben ändern.',
      en: 'Printed, digital and PDF receipts now take name and address from your master data (§ 6 KassenSichV). If the official name differs from the display name, it is printed as well. Custom receipt templates without an address get it automatically; the template designer has a new “Official name” field. Also: while an event with the Cloud-TSE is running, deactivating the TSE asks once more, because cash stops working immediately. The export button is now called “TSE export (ZIP with TAR)”, and a failed Kassenmeldung is only resent when your details change.',
    },
  },
  {
    datum: '2026-12-18',
    art: 'verbessert',
    titel: {
      de: 'Klarer Hinweis im Shop, wenn online nicht bezahlt werden kann',
      en: 'Clear notice in the shop when online payment isn’t possible',
    },
    kurz: {
      de: 'Ist SumUp nicht eingerichtet, zeigt der Shop jetzt gleich „Online-Bestellung ist gerade nicht möglich“ statt eines Fehlers an der Kasse – und das Dashboard warnt dich vorher.',
      en: 'If SumUp isn’t set up, the shop now says right away that online ordering isn’t possible, instead of failing at checkout – and the dashboard warns you beforehand.',
    },
    text: {
      de: 'Im Shop und über die Tisch-QR-Codes wird online mit SumUp bezahlt. Ist SumUp für deine Organisation nicht eingeschaltet oder nicht fertig eingerichtet, zeigen Shop und Tisch-QR-Codes jetzt die Speisekarte mit dem Hinweis „Online-Bestellung ist gerade nicht möglich – bitte bestell an der Theke oder beim Personal“, und der Weg zur Kasse ist gesperrt. Vorher kamen deine Gäste bis zur Kasse und sahen dort nur „Etwas ist schiefgelaufen“. Im Dashboard warnt dich die Shop-Einstellung der Veranstaltung und die Seite der Tisch-QR-Codes, solange SumUp fehlt. Im Testmodus geht die Testbestellung wie bisher auch ohne SumUp.',
      en: 'In the shop and via the table QR codes, guests pay online with SumUp. If SumUp isn’t switched on or fully set up for your organization, the shop and the table QR codes now show the menu with the notice “Online ordering isn’t possible right now – please order at the counter or from the staff”, and checkout is blocked. Before, your guests got all the way to checkout and only saw “Something went wrong”. In the dashboard, the event’s shop settings and the table QR code page warn you while SumUp is missing. In test mode, test orders still work without SumUp.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Testzahlungen im Testmodus, neue Vereine starten mit „Alle Funktionen“',
      en: 'Test payments in test mode, new clubs start with “Alle Funktionen”',
    },
    kurz: {
      de: 'Im Testmodus kassierst du an der Kasse mit „Bar (Test)“ und „Karte (Test)“ – ohne Geld, auch ohne TSE und SumUp. Neue Organisationen starten in „Alle Funktionen“.',
      en: 'In test mode the POS takes “Bar (Test)” and “Karte (Test)” – simulated, without money, even without TSE or SumUp. New organizations start in “Alle Funktionen” (all features).',
    },
    text: {
      de: 'Solange eine Veranstaltung im Testmodus ist, bietet die Kasse „Bar (Test)“ und „Karte (Test)“ an. So probierst du den ganzen Kassenablauf aus – mit Rückgeldrechner, Bon und Abrechnung –, ohne dass Geld gebucht wird: Testzahlungen öffnen keine Kassenlade, stehen nicht im Kassenbuch, nicht im DSFinV-K-Export und in der Kellnerabrechnung nur als Training. Beim Aktivieren der Veranstaltung werden sie mit den Testbestellungen gelöscht. Das geht in jeder Betriebsart außer „Nur Bons“. Neue Organisationen starten außerdem in „Alle Funktionen“, auch in Deutschland, und „Alle Funktionen“ ist dort jederzeit wählbar. Ohne aktive Cloud-TSE kassierst du in Deutschland weiter mit Karte und online; Bargeld kommt mit der Cloud-TSE. Bestehende Organisationen behalten ihre Betriebsart.',
      en: 'While an event is in test mode, the POS offers “Bar (Test)” and “Karte (Test)” (test cash, test card). You can try the whole checkout – with change calculator, receipt and settlement – without booking any money: test payments never open the cash drawer, are not in the cash book, not in the DSFinV-K export and count only as training in the waiter settlement. When you activate the event they are deleted together with the test orders. This works in every operating mode except “Nur Bons” (orders only). New organizations now start in “Alle Funktionen” (all features), also in Germany, and the mode can be chosen there at any time. Without an active Cloud-TSE, German clubs keep taking card and online payments; cash comes with the Cloud-TSE. Existing organizations keep their operating mode.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Inhalt melden in Shop und Helferseiten',
      en: 'Report content in shops and on helper pages',
    },
    kurz: {
      de: 'In der Fußzeile von Shop und Helferseiten steht jetzt „Inhalt melden“. Wird ein Inhalt deines Vereins eingeschränkt, bekommst du eine Begründung per E-Mail.',
      en: 'The footer of shops and helper pages now has “Inhalt melden” (report content). If content of your club is restricted, you receive a statement of reasons by e-mail.',
    },
    text: {
      de: 'Über den Link „Inhalt melden“ in der Fußzeile des Shops und der Helferseiten kann jeder einen Inhalt melden, den er für rechtswidrig hält – mit Fundstelle, Begründung, Name und E-Mail-Adresse. So verlangt es der Digital Services Act. Wir prüfen jede Meldung. Wird ein Inhalt deines Vereins eingeschränkt, etwa ein Artikel entfernt oder der Shop gesperrt, bekommen die Admins deiner Organisation eine Begründung per E-Mail: welche Maßnahme, warum und wie du widersprechen kannst. Wer gemeldet hat, nennen wir nicht. Zentrale Kontaktstelle ist hello@openeos.de.',
      en: 'Using the “Inhalt melden” (report content) link in the footer of the shop and the helper pages, anyone can report content they consider illegal – with location, explanation, name and e-mail address, as required by the Digital Services Act. We review every report. If content of your club is restricted, e.g. an item removed or the shop blocked, the admins of your organization receive a statement of reasons by e-mail: which action, why and how you can object. We do not name the reporter. The single point of contact is hello@openeos.de.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Widerrufsfunktion für deinen Shop',
      en: 'Withdrawal function for your shop',
    },
    kurz: {
      de: 'Besteht für deine Shop-Bestellungen ein Widerrufsrecht, schaltest du es in den rechtlichen Angaben ein – der Shop zeigt dann „Vertrag widerrufen“.',
      en: 'If your shop orders come with a right of withdrawal, turn it on in the legal information – the shop then shows “Vertrag widerrufen” (withdraw from contract).',
    },
    text: {
      de: 'Für Speisen und Getränke zu einer Veranstaltung besteht in aller Regel kein Widerrufsrecht. Verkaufst du im Shop aber etwa Vereins-T-Shirts, kann eines bestehen – dann brauchst du seit Juni 2026 eine elektronische Widerrufsfunktion. Unter Einstellungen → Rechtliche Angaben schaltest du „Für Bestellungen besteht ein Widerrufsrecht“ ein. Der Shop zeigt dann in der Fußzeile und in der Bestellbestätigung „Vertrag widerrufen“. Gäste geben Name, E-Mail-Adresse und Bestellnummer an und bestätigen den Widerruf; sie bekommen sofort eine Eingangsbestätigung mit Datum und Uhrzeit, und du bekommst den Widerruf per E-Mail. Ob ein Widerrufsrecht besteht, entscheidest du als Verkäufer – das Handbuch erklärt, worauf es ankommt.',
      en: 'Food and drinks for an event generally come without a right of withdrawal. But if your shop sells e.g. club T-shirts, one may exist – and since June 2026 you then need an electronic withdrawal function. Under Settings → Legal information turn on “Orders come with a right of withdrawal”. The shop then shows “Vertrag widerrufen” (withdraw from contract) in the footer and in the order confirmation. Guests enter name, e-mail address and order number and confirm the withdrawal; they immediately receive a confirmation of receipt with date and time, and you receive the withdrawal by e-mail. As the seller you decide whether a right of withdrawal exists – the manual explains what matters.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Assistent: Vorschläge sind als KI-generiert gekennzeichnet',
      en: 'Assistant: suggestions are labelled as AI-generated',
    },
    kurz: {
      de: 'Vorschläge des Assistenten tragen bis zur Übernahme den Hinweis „KI-generierter Vorschlag“.',
      en: 'Assistant suggestions carry the label “AI-generated suggestion” until you apply them.',
    },
    text: {
      de: 'Was der Assistent mit dem Sprachmodell erzeugt – die Vorschau beim Speisekarten-Import und Icon-Vorschläge aus dem Sprachmodell – trägt jetzt den Hinweis „KI-generierter Vorschlag“, bis du ihn übernimmst. So verlangt es die KI-Verordnung der EU ab Dezember 2026. Übernommen wird weiterhin nichts von allein, und in deinen Produkten steht der Hinweis nicht.',
      en: 'What the assistant generates with the language model – the menu import preview and icon suggestions from the language model – now carries the label “AI-generated suggestion” until you apply it, as required by the EU AI Act from December 2026. Nothing is applied on its own, and your products do not carry the label.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Rechtliches: Leistungsbeschreibung, Data Act und TSE-Einsatzbedingungen',
      en: 'Legal: service description, Data Act and TSE conditions of use',
    },
    kurz: {
      de: 'Unter „Rechtliches“ findest du jetzt auch Anlage 1 (Leistungsbeschreibung und Preisliste), die Data-Act-Seite und – mit Cloud-TSE – deren Einsatzbedingungen.',
      en: 'Under “Legal” you now also find annex 1 (service description and price list), the Data Act page and – with the Cloud-TSE – its conditions of use.',
    },
    text: {
      de: 'Die Rechtstexte von OpenEOS gibt es in der Fassung vom 18. November 2026, dazu neu die Anlage 1 zu den AGB mit Leistungsbeschreibung und Preisliste. Fallen die Kernfunktionen an einem gebuchten Veranstaltungstag insgesamt länger als 60 Minuten aus, bekommst du den Preis für diesen Tag zurück. Auf openeos.de/data-act steht, wo deine Daten verarbeitet werden, wie wir sie vor Zugriffen aus Drittstaaten schützen, in welchen Formaten du sie exportierst und wie ein Anbieterwechsel abläuft – ohne Wechselentgelt. Ist die Cloud-TSE verfügbar, zeigt „Rechtliches“ außerdem die Einsatzbedingungen des TSE-Herstellers. Den Quellcode von OpenEOS verlinken Website, App und Shop unter „Quellcode“.',
      en: 'The OpenEOS legal texts are available in the version of 18 November 2026, plus the new annex 1 to the terms with service description and price list. If the core functions are unavailable for more than 60 minutes in total on a booked event day, you get the price for that day back. openeos.de/en/data-act explains where your data is processed, how we protect it against access from third countries, in which formats you export it and how switching provider works – without switching charges. When the Cloud-TSE is available, “Legal” also shows the conditions of use of the TSE manufacturer. Website, app and shop link the OpenEOS source code under “Source code”.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Wertmarken: verkaufen, annehmen, zurücktauschen',
      en: 'Tokens: sell, accept, buy back',
    },
    kurz: {
      de: 'Gäste kaufen an der Zentralkasse Wertmarken und bezahlen damit an den Ständen – mit richtiger Umsatzsteuer, Kassenbuch und Abrechnung. Nur in „Alle Funktionen“, in Deutschland mit Cloud-TSE.',
      en: 'Guests buy tokens at the central cash desk and pay with them at the stands – with correct VAT, cash book and settlement. Only in "All features", in Germany with the Cloud-TSE.',
    },
    text: {
      de: 'Unter „Wertmarken“ legst du deine Marken an, zum Beispiel „2-€-Marke“ oder „Getränkemarke“, mit Nennwert und Farbe. Standard ist der Mehrzweckgutschein: Der Verkauf der Marke ist kein Umsatz, die Umsatzsteuer entsteht erst beim Einlösen mit dem Satz der Ware (7 % Speisen, 19 % Getränke). Gilt eine Marke nur für Artikel mit genau einem Steuersatz, kannst du sie als Einzweckgutschein führen; dann wird sie beim Verkauf versteuert. An der Kasse verkaufst du Marken bar oder mit Karte („Wertmarken verkaufen“), an den Ständen tippst du beim Kassieren ein, wie viele Marken der Gast gibt – den Rest zahlt er bar oder mit Karte. Wechselgeld in Marken gibt es nicht; zahlt jemand mit Marken zu viel, buchst du den Rest auf Wunsch als Trinkgeld. Ein Rücktausch gegen Bargeld geht nur, wenn du ihn für die Marke erlaubst, mit Beleg und Unterschrift. Bericht, Kassenbuch, Kellnerabrechnung und der Export für das Finanzamt (DSFinV-K) zeigen verkaufte, eingelöste, zurückgetauschte und noch umlaufende Marken. Weil Marken wie Bargeld angenommen werden, gibt es sie nur in der Betriebsart „Alle Funktionen“ – in Deutschland nur mit aktiver Cloud-TSE.',
      en: 'Under "Tokens" you set up your tokens, for example "2 € token" or "drink token", with face value and colour. The default is the multi-purpose voucher: selling the token is not revenue, VAT arises only when it is redeemed, at the rate of the goods (7 % food, 19 % drinks). If a token only covers items with exactly one VAT rate, you can run it as a single-purpose voucher; then it is taxed when sold. At the till you sell tokens for cash or card ("Sell tokens"); at the stands you enter how many tokens the guest hands over when taking payment – the rest is paid in cash or by card. There is no change in tokens; if someone pays too much with tokens, you can book the rest as a tip. Buying tokens back for cash only works if you allow it for the token, with a receipt and signature. Report, cash book, server settlement and the tax export (DSFinV-K) show tokens sold, redeemed, bought back and still in circulation. Because tokens are accepted like cash, they are only available in the operating mode "All features" – in Germany only with an active Cloud-TSE.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Bewirtungsbeleg an der Kasse',
      en: 'Hospitality receipt at the till',
    },
    kurz: {
      de: 'Gäste, die geschäftlich bewirten, bekommen an der Kasse einen Bewirtungsbeleg mit eigener Nummer – gedruckt, als QR-Code oder per E-Mail.',
      en: 'Guests who entertain on business get a hospitality receipt with its own number at the till – printed, as a QR code or by e-mail.',
    },
    text: {
      de: 'Unter „Beleg“ gibt es nach dem Kassieren und im Verlauf jetzt „Bewirtungsbeleg“. Die Kasse stellt eine Rechnung mit fortlaufender Nummer (B-2026-0001) aus: Name, Anschrift und Steuernummer deines Vereins, Tag der Bewirtung, jede Position einzeln, Netto, Umsatzsteuer und Brutto je Steuersatz (bei Kleinunternehmern der Hinweis auf § 19 UStG), Trinkgeld als eigene Zeile und die TSE-Angaben. Über 250 € trägt die Kasse den Namen des Bewirtenden ein. Darunter stehen Leerzeilen für Anlass, Teilnehmer und Unterschrift, die der Gast von Hand ausfüllt. Der Beleg wird unveränderlich gespeichert und zehn Jahre aufbewahrt; jeder weitere Ausdruck ist als „Kopie“ markiert. Dafür brauchst du den offiziellen Namen, die Anschrift und – über 250 € – die Steuernummer deines Vereins in den Einstellungen. Danke an till-mueller für die Idee.',
      en: 'Under "Receipt" there is now "Hospitality receipt" after taking payment and in the history. The till issues an invoice with its own consecutive number (B-2026-0001): your club’s name, address and tax number, the day of the hospitality, every item on its own, net, VAT and gross per rate (for small businesses the note on § 19 UStG), the tip on its own line and the TSE details. Above 250 € the till adds the name of the host. Below are blank lines for occasion, guests and signature, which the guest fills in by hand. The receipt is stored unchangeable and kept for ten years; every further print is marked "Copy". For this you need your club’s official name, address and – above 250 € – tax number in the settings. Thanks to till-mueller for the idea.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Live-Kassensturz und Trinkgeld-Auszahlung',
      en: 'Live cash check and tip payout',
    },
    kurz: {
      de: 'Der Live-Kassensturz zeigt jederzeit, wie viel Bargeld jede Bedienung haben muss; Kellnerabrechnungen sind mit Cloud-TSE abgesichert, und angestellten Bedienungen zahlst du Kartentrinkgeld mit Beleg aus.',
      en: 'The live cash check shows at any time how much cash every server should have; server settlements are secured with the Cloud-TSE, and you pay out card tips to employed servers with a receipt.',
    },
    text: {
      de: 'Unter „Kellnerabrechnungen“ findest du den Live-Kassensturz: für jede Bedienung das Soll bar seit ihrer letzten Abrechnung, wo das Geld liegt, Kartenzahlungen, Trinkgeld und offene Tische – praktisch, wenn das Finanzamt zur Kassen-Nachschau kommt. Die Schichtleitung sieht ihn auch an der Kasse. Mit Cloud-TSE wird jede Kellnerabrechnung mit Soll, gezähltem Betrag und Differenz von der TSE abgesichert; ein Nachdruck trägt den Vermerk „Kopie“. Kellnerabrechnungen werden ausschließlich elektronisch erzeugt und aufbewahrt. Für Bedienungen mit „Arbeitnehmer (Lohnkonto)“ kannst du offenes Kartentrinkgeld bar auszahlen – mit eigenem Beleg und Quittung, auch direkt bei der Abrechnung. Bei Ehrenamtlichen gehört das Trinkgeld dem Verein, deshalb ist die Auszahlung dort gesperrt.',
      en: 'Under "Server settlements" you find the live cash check: for every server the expected cash since their last settlement, where the money is, card payments, tips and open tables – handy when the tax office comes for a cash inspection. Shift leads see it at the till too. With the Cloud-TSE every server settlement is secured with the expected amount, the counted amount and the difference; a reprint is marked "Copy". Server settlements are created and kept electronically only. For servers marked "Employee (payroll)" you can pay out open card tips in cash – with its own receipt and acknowledgement, also right at the settlement. For volunteers the tips belong to the club, so the payout is blocked there.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Trinkgeld mit dem richtigen Steuersatz',
      en: 'Tips with the right VAT rate',
    },
    kurz: {
      de: 'Trinkgeld, das in die Vereinskasse geht, wird jetzt mit dem Steuersatz der Speisen und Getränke versteuert; Trinkgeld angestellter Bedienungen bleibt steuerfrei.',
      en: 'Tips that go to the club are now taxed at the rate of the food and drinks; tips of employed servers stay tax-free.',
    },
    text: {
      de: 'Nach Rücksprache mit einem Steuerberater gilt: Trinkgeld an einen umsatzsteuerpflichtigen Verein gehört zum Entgelt. OpenEOS verteilt es deshalb im Verhältnis der Nettobeträge auf 7 % und 19 % – auf dem Bon, in der Cloud-TSE, im DSFinV-K-Export und im Bericht „Umsatzsteuer“. Der Bon zeigt das Trinkgeld als eigene Zeile. Nur wenn eine Bedienung „Arbeitnehmer (Lohnkonto)“ ist, gilt ihr Trinkgeld als Trinkgeld an Angestellte (steuerfrei). Das stellst du jetzt je Bedienung ein, nicht mehr für den ganzen Verein. Ehrenamtliche Helfer sind keine Arbeitnehmer. Kleinunternehmer weisen weiterhin keine Steuer aus.',
      en: 'After consulting a tax advisor: tips paid to a VAT-liable club are part of the consideration. OpenEOS therefore splits them onto 7 % and 19 % in proportion to the net amounts – on the receipt, in the Cloud-TSE, in the DSFinV-K export and in the "VAT" report. The receipt shows the tip as its own line. Only if a server is marked "Employee (payroll)" do their tips count as tips to employees (tax-free). You now set this per server instead of for the whole club. Volunteers are not employees. Small businesses still show no VAT.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Kleinunternehmer-Hinweis auf jedem Beleg',
      en: 'Small business notice on every receipt',
    },
    kurz: {
      de: 'Bons von Kleinunternehmern tragen jetzt den Hinweis auf die Steuerbefreiung nach § 19 UStG; dazu warnt das Dashboard, wenn dein Umsatz die Grenze erreicht.',
      en: 'Receipts of small businesses now carry the notice on the tax exemption under § 19 UStG; the dashboard warns you when your revenue approaches the limit.',
    },
    text: {
      de: 'Kassenbon, Erstattungsbeleg und Pfandrückgabe zeigen bei Kleinunternehmern „Steuerfrei nach § 19 Abs. 1 UStG (Kleinunternehmer)“ und nie einen Steuerbetrag. Erreicht dein Umsatz in OpenEOS 80 % der 100.000-€-Grenze im laufenden Jahr, siehst du einen Hinweis im Dashboard. Wirst du umsatzsteuerpflichtig, stellst du das mit Cloud-TSE über „Steuerstatus ändern“ um: OpenEOS erstellt vorher einen Kassenabschluss, damit alle bisherigen Buchungen noch steuerfrei abgeschlossen sind.',
      en: 'For small businesses, receipts, refund receipts and deposit returns show "Tax-exempt under § 19 (1) UStG (small business)" and never a VAT amount. When your revenue in OpenEOS reaches 80 % of the 100,000 € limit of the current year, the dashboard shows a notice. If you become VAT-liable and use the Cloud-TSE, switch via "Change tax status": OpenEOS creates a cash point closing first so that all earlier bookings are closed as tax-exempt.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Kassenbuch: Wechselgeld aus der Vereinskasse',
      en: 'Cash book: change money from the club cash box',
    },
    kurz: {
      de: 'Wechselgeld aus der Vereinskasse buchst du jetzt als „Wechselgeld aus Vereinskasse“, den Anfangsbestand nur noch für den Rest vom letzten Abschluss.',
      en: 'Change money from the club cash box is now booked as "Change money from club cash box"; the opening balance is only for what was left at the last closing.',
    },
    text: {
      de: 'Nach Rücksprache mit einem Steuerberater ist der Anfangsbestand nur das Bargeld, das beim Öffnen schon in der Kasse liegt. OpenEOS schlägt dafür den zuletzt gezählten Bestand vor. Wechselgeld, das du aus der Vereinskasse holst, ist ein Geldtransit („Wechselgeld aus Vereinskasse“), das Abschöpfen am Ende ebenso („Abschöpfung an Vereinskasse“). Bisherige Einträge bleiben gültig. Gibt der Verein Pfandbecher zurück, die vor der Umstellung im November ohne Umsatzsteuer verkauft wurden, mindern sie die Steuer nicht mehr: OpenEOS bucht sie zuerst gegen diesen Altsaldo und zeigt den Rest in den Pfand-Einstellungen.',
      en: 'After consulting a tax advisor, the opening balance is only the cash already in the drawer when you open it. OpenEOS suggests the last counted amount for it. Change money you take from the club cash box is a cash transfer ("Change money from club cash box"), and so is skimming at the end ("Transfer to club cash box"). Existing entries stay valid. Returned deposit cups that were sold without VAT before the switch in November no longer reduce VAT: OpenEOS books them against this old balance first and shows what is left in the deposit settings.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Beleg per QR-Code oder E-Mail',
      en: 'Receipt by QR code or e-mail',
    },
    kurz: {
      de: 'Nach dem Kassieren bietest du den Beleg als QR-Code, per E-Mail oder gedruckt an – auch später aus dem Verlauf.',
      en: 'After taking payment you offer the receipt as a QR code, by e-mail or printed – also later from the history.',
    },
    text: {
      de: 'Nach jeder Zahlung zeigt die Kasse jetzt „Beleg“: Mit „QR-Code“ scannt der Gast den Beleg mit dem Handy und öffnet ihn als Seite mit PDF zum Herunterladen, „E-Mail“ schickt ihn mit PDF-Anhang, „Bon drucken“ druckt ihn auf dem Bondrucker der Kasse – auch wenn der automatische Kassenbon aus ist. „Kein Beleg“ schließt das Fenster. Der digitale Beleg zeigt dasselbe wie der gedruckte Bon, mit MwSt, Pfand und TSE-Angaben, aber ohne Namen von Gästen. Die E-Mail-Adresse wird nur für den Versand verwendet und nicht gespeichert. Ein Beleg-Link bleibt 90 Tage gültig; aus dem Verlauf der Kasse kannst du den Beleg jederzeit neu ausgeben. So erfüllst du die Belegausgabepflicht auch ohne Papier, wenn der Gast einverstanden ist.',
      en: 'After every payment the till now shows "Receipt": with "QR code" the guest scans the receipt with their phone and opens it as a page with a PDF to download, "E-mail" sends it with a PDF attached, and "Print receipt" prints it on the till’s receipt printer – even if the automatic receipt is off. "No receipt" closes the window. The digital receipt shows the same as the printed one, with VAT, deposit and TSE details, but without guest names. The e-mail address is only used for sending and is not stored. A receipt link stays valid for 90 days; from the till’s history you can hand out the receipt again at any time. This way you meet the obligation to issue receipts without paper, if the guest agrees.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Bedienungen mit PIN und Kellnerabrechnung',
      en: 'Servers with PIN and server settlement',
    },
    kurz: {
      de: 'Bedienungen ohne Konto melden sich per PIN an gemeinsamen Kassen an; jede Buchung zeigt, wer sie gebucht hat, und am Schichtende gibt es die Abrechnung mit Bon.',
      en: 'Servers without an account sign in at shared tills with a PIN; every booking shows who made it, and at the end of the shift there is a settlement with a receipt.',
    },
    text: {
      de: 'Unter „Bedienungen“ legst du deine Helferinnen und Helfer mit einer Namensliste an, ohne Konto und ohne E-Mail. Jede Person bekommt eine PIN, die du als PIN-Zettel ausdruckst. Stellst du eine Kasse auf „Gemeinsame Kasse“, meldet sich vor dem Buchen jede Bedienung mit ihrer PIN an, wechselt in Sekunden und sperrt die Kasse, wenn sie geht; ihr Warenkorb bleibt so lange gemerkt. Bestellungen, Zahlungen, Stornos und Pfand zeigen dann, wer gebucht hat, und Tische tragen die Farbe ihrer Bedienung. Über den Chip mit dem Namen sieht jede Bedienung ihren Zwischenstand; die Schichtleitung rechnet am Ende ab, mit Bon und Unterschriftszeilen. Offene Tische übergibst du vorher an eine andere Bedienung. Im Bericht „Bedienungen“ und im Bestellexport findest du die Zahlen je Person. Hast du an einer Kasse bisher „PIN verlangen“ genutzt, läuft sie jetzt als gemeinsame Kasse; Mitglieds-PINs gelten weiter, leg für Helfer aber besser Bedienungen statt Mitglieder an. Bedienungsdaten werden nach festen Fristen anonymisiert, Details stehen in der Dokumentation.',
      en: 'Under "Servers" you add your helpers from a list of names, without an account and without an e-mail address. Everyone gets a PIN that you print as a PIN slip. If you set a till to "Shared till", every server signs in with their PIN before booking, switches in seconds and locks the till when leaving; their cart is kept in the meantime. Orders, payments, cancellations and deposits then show who booked them, and tables carry the color of their server. Via the chip with their name every server sees their running total; at the end the shift lead settles them, with a receipt and signature lines. Hand open tables over to another server first. The "Servers" report and the order export show the figures per person. If a till used "Require PIN" so far, it now runs as a shared till; member PINs keep working, but for helpers it is better to add servers instead of members. Server data is anonymized after fixed periods; details are in the documentation.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Drei Betriebsarten statt Bargeld-Schalter',
      en: 'Three operating modes instead of a cash switch',
    },
    kurz: {
      de: 'Unter „Betriebsart“ wählst du „Nur Bons“, „Bargeldlos“ oder „Alle Funktionen“; das Land deiner Organisation ist jetzt Pflicht.',
      en: 'Under "Operating mode" you choose "Orders only", "Cashless" or "All features"; your organization’s country is now required.',
    },
    text: {
      de: 'Aus dem Schalter „Bargeldloser Modus“ sind drei Betriebsarten geworden, die du als Admin unter Einstellungen → Organisation → Betriebsart wählst. „Nur Bons“ nimmt Bestellungen auf und schickt sie an Küche und Theke, ohne Preise und Zahlungen; kassiert wird außerhalb, etwa mit Wertmarken. „Bargeldlos“ bietet alles mit Karte und Online-Zahlung, nur ohne Bargeld. „Alle Funktionen“ nimmt auch Bargeld an, in Deutschland nur mit Cloud-TSE. Jede Organisation braucht dafür jetzt ein Land, bestehende fragt OpenEOS einmal danach. Sie arbeiten als „Alle Funktionen (Bestand)“ weiter, bis du wechselst; war der bargeldlose Modus an, bist du schon in „Bargeldlos“. Jeder Wechsel steht im Verlauf, und für „Nur Bons“ und „Bargeldlos“ gibt es eine Herstellerbescheinigung für deine Verfahrensdokumentation.',
      en: 'The "Cashless mode" switch has become three operating modes, which you as an admin choose under Settings → Organization → Operating mode. "Orders only" takes orders and sends them to the kitchen and bar, without prices and payments; money is taken outside OpenEOS, for example with tokens. "Cashless" offers everything with card and online payment, just without cash. "All features" also accepts cash, in Germany only with the Cloud TSE. For this every organization now needs a country, and existing ones are asked once. They keep working as "All features (existing)" until you switch; if cashless mode was on, you are already in "Cashless". Every switch is listed in the history, and for "Orders only" and "Cashless" there is a manufacturer’s certificate for your process documentation.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Erinnerungen zu deinen Veranstaltungen',
      en: 'Reminders for your events',
    },
    kurz: {
      de: 'Eine Woche vor dem Fest kommt eine Checkliste per E-Mail, am Vortag die wichtigsten Zeiten und danach ein Rückblick mit Zahlen.',
      en: 'A week before your event you get a checklist by e-mail, the day before the key times, and afterwards a review with figures.',
    },
    text: {
      de: "Als Admin bekommst du jetzt Mails zu deinen Veranstaltungen. Eine Woche vorher „Dein Fest rückt näher“ mit einer Checkliste aus deinen echten Daten: Kassen verbunden, Drucker online und Testdruck, Bedienungen, Produkte und Preise, Impressum und Datenschutzhinweis für Shop und QR-Bestellung, Betriebsart und Cloud-TSE, jeweils mit Haken oder Kreuz und einem Link an die richtige Stelle. Am Tag vor dem Verkaufsstart „Morgen geht's los“ mit der Uhrzeit, ab der echt verkauft wird, dem Hinweis, dass die Testbestellungen dann gelöscht werden, und der Nummer des Notfall-Supports. Nach dem Fest „Danke! So lief dein Fest“ mit Bestellungen, Umsatz und den drei meistverkauften Produkten, ohne Testbestellungen, und Links zu Berichten, CSV-Export und Kellnerabrechnungen. Ist eine Veranstaltung zehn Tage vorher noch im Testmodus, erinnern wir dich ans Freischalten, so früh, dass du nach dem Buchen noch kostenlos stornieren kannst. Unter Einstellungen → Organisation → Benachrichtigungen schaltest du jede Mail für alle Admins ab, unter Einstellungen → Persönlich → Einstellungen nur für dich.",
      en: 'As an admin you now get e-mails about your events. A week before, "Your event is coming up" with a checklist from your real data: tills connected, printers online and a test print, servers, products and prices, imprint and privacy notice for the shop and QR ordering, operating mode and Cloud TSE, each with a tick or a cross and a link to the right place. The day before sales start, "Tomorrow is the day" with the time real sales begin, the note that test orders are deleted then, and the emergency support number. After the event, "Thank you! This is how your event went" with orders, revenue and the three best-selling products, without test orders, and links to reports, CSV export and server settlements. If an event is still in test mode ten days before, we remind you to activate it, early enough that you can still cancel free of charge after booking. Under Settings → Organization → Notifications you turn each e-mail off for all admins, under Settings → Personal → Preferences just for you.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Geplant, Aktiv, Beendet: Phasen einer Veranstaltung',
      en: 'Planned, Active, Ended: the phases of an event',
    },
    kurz: {
      de: 'Nach dem Freischalten testest du weiter, echt verkauft wird ab dem Vorabend, und nach dem letzten Tag bleibt bis 12 Uhr Kulanz.',
      en: 'After activation you keep testing, real sales start the evening before, and after the last day there is grace time until noon.',
    },
    text: {
      de: 'Eine freigeschaltete Veranstaltung verkauft nicht mehr sofort und unbegrenzt echt. Bis zum Verkaufsstart ist sie „Geplant“: Kasse, Tische und QR-Bestellung buchen Testbestellungen. Echte Verkäufe beginnen zwölf Stunden vor dem ersten Veranstaltungstag, bei einem Fest am 16. also am 15. um 18 Uhr, damit du schon am Aufbauabend kassieren kannst; den Vorlauf änderst du unter „Echter Verkauf beginnt vorher“. Dann werden die Testbestellungen gelöscht, deine Einrichtung bleibt. Nach dem letzten Tag hast du bis 12 Uhr Zeit für späte Deckel, danach ist die Veranstaltung „Beendet“: keine neuen Bestellungen, kassieren, erstatten und auswerten geht weiter. Mit „Vorverkauf im Shop“ nimmt dein Shop schon vorher echte Bestellungen an. Ab dem Verkaufsstart steht der Beginn fest, das Ende kannst du nur noch vorziehen.',
      en: 'An activated event no longer sells for real straight away and without end. Until sales start it is "Planned": the till, tables and QR ordering book test orders. Real sales start twelve hours before the first event day, so for a party on the 16th that is 6 pm on the 15th, and you can already take money on the set-up evening; you change the lead time under "Real sales start earlier". Then the test orders are deleted and your setup stays. After the last day you have until noon for late tabs, then the event is "Ended": no new orders, while taking payments, refunds and reports keep working. With "Shop pre-sale" your shop takes real orders even before that. Once sales have started the start date is fixed, and the end can only be brought forward.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Neue Rechtstexte und der Bereich „Rechtliches“',
      en: 'New legal texts and the "Legal" area',
    },
    kurz: {
      de: 'AGB, Auftragsverarbeitungsvertrag, Datenschutzerklärung und Impressum sind neu; du bestätigst sie einmal und findest alles unter „Rechtliches“.',
      en: 'Terms, data processing agreement, privacy policy and imprint are new; you confirm them once and find everything under "Legal".',
    },
    text: {
      de: 'Wir haben unsere AGB, den Auftragsverarbeitungsvertrag (AVV), die Datenschutzerklärung und das Impressum neu gefasst. Sie stehen auf openeos.de als eigene Seiten mit PDF, ältere Fassungen bleiben unter ihrem Datum abrufbar. Als Admin einer Organisation bestätigst du die neuen AGB und den AVV einmal in einem Fenster nach der Anmeldung; bei der Registrierung setzt du dafür zwei Häkchen. Unter „Rechtliches“ im Benutzermenü und in den Einstellungen findest du alle Texte, welche Fassung du wann akzeptiert hast, die Liste der Unterauftragsverarbeiter, die Angaben für die Meldung deiner Kasse beim Finanzamt über ELSTER und eine Vorlage für den Datenschutzhinweis deines Shops.',
      en: 'We have rewritten our terms (AGB), the data processing agreement (AVV), the privacy policy and the imprint. They are on openeos.de as separate pages with a PDF, and older versions stay available under their date. As an admin of an organization you confirm the new terms and the AVV once in a window after signing in; when registering you tick two boxes for it. Under "Legal" in the user menu and in the settings you find all texts, which version you accepted and when, the list of sub-processors, the details for reporting your till to the tax office via ELSTER and a template for your shop’s privacy notice.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Shop und QR-Bestellung nur mit Impressum und Datenschutzhinweis',
      en: 'Shop and QR ordering only with imprint and privacy notice',
    },
    kurz: {
      de: 'Fehlen Impressum oder Datenschutzhinweis deines Vereins, nehmen Shop und QR-Bestellung keine Bestellungen an; eine Vorlage hilft beim Datenschutzhinweis.',
      en: 'If your club’s imprint or privacy notice is missing, the shop and QR ordering take no orders; a template helps with the privacy notice.',
    },
    text: {
      de: 'Wer online verkauft, braucht ein Impressum und einen Datenschutzhinweis. Fehlt bei deiner Organisation eines davon, zeigt der Online-Shop zwar die Speisekarte, nimmt aber keine Bestellungen an, auch im Testmodus nicht; dasselbe gilt für die Bestellung per QR-Code am Tisch. In der Veranstaltung weist OpenEOS dich darauf hin und führt dich mit „Rechtliche Angaben eintragen“ direkt zum Formular. Für den Datenschutzhinweis gibt es unter „Rechtliches“ eine Vorlage: Name, Anschrift und E-Mail deiner Organisation sind schon eingesetzt, den Rest füllst du aus und übernimmst den Text mit einem Klick. Vor dem Bezahlen steht im Shop außerdem, bei wem der Gast bestellt.',
      en: 'Anyone selling online needs an imprint and a privacy notice. If your organization lacks either of them, the online shop still shows the menu but takes no orders, not even in test mode; the same applies to ordering by QR code at the table. In the event OpenEOS points this out and takes you straight to the form with "Add legal information". For the privacy notice there is a template under "Legal": your organization’s name, address and e-mail are already filled in, you complete the rest and adopt the text with one click. Before paying, the shop now also says who the guest is ordering from.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Assistent: Speisekarte importieren und Icons vorschlagen',
      en: 'Assistant: import your menu and suggest icons',
    },
    kurz: {
      de: 'Lade Fotos, eine PDF oder den Text deiner Speisekarte hoch, und der Assistent macht daraus Kategorien und Produkte, die du vor dem Anlegen prüfst.',
      en: 'Upload photos, a PDF or the text of your menu, and the assistant turns it into categories and products that you check before they are created.',
    },
    text: {
      de: 'Der neue Assistent nimmt dir beim Einrichten Arbeit ab. Ein Admin schaltet ihn unter Einstellungen → Organisation → Assistent ein. Danach öffnest du auf der Produktseite „Importieren“ und lädst im Reiter „Speisekarte“ Fotos oder eine PDF hoch oder fügst den Text ein. Daraus entsteht ein Vorschlag mit Kategorien, Produkten, Preisen, Mehrwertsteuer, Pfand, Größen und Icons, den du in einer Tabelle prüfst; angelegt wird erst, wenn du bestätigst. Im Produktformular schlägt „Vorschlag“ bis zu drei passende Icons vor. Dafür nutzen wir ein Sprachmodell von IONOS, das in einem IONOS-Rechenzentrum in Berlin läuft; die Inhalte werden dort nach Angaben von IONOS nicht gespeichert und nicht zum Trainieren verwendet. Übertragen werden nur Speisekarte und Produktnamen, und hochgeladene Dateien löscht OpenEOS spätestens nach 24 Stunden.',
      en: 'The new assistant saves you work during setup. An admin switches it on under Settings → Organization → Assistant. Then you open "Import" on the products page and, in the "Menu" tab, upload photos or a PDF or paste the text. This becomes a suggestion with categories, products, prices, VAT, deposits, sizes and icons, which you check in a table; nothing is created until you confirm. In the product form "Suggest" proposes up to three matching icons. For this we use a language model from IONOS that runs in an IONOS data centre in Berlin; according to IONOS, the content is not stored there and not used for training. Only the menu and product names are transferred, and OpenEOS deletes uploaded files after 24 hours at the latest.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Pfand mit Steuersatz und Beleg zur Rückgabe',
      en: 'Deposits with a VAT rate and a return receipt',
    },
    kurz: {
      de: 'Jeder Pfand-Typ hat einen Steuersatz, jede Pfandauszahlung bekommt einen Beleg, und ein neuer Bericht zeigt die Umsatzsteuer je Satz.',
      en: 'Every deposit type has a VAT rate, every deposit payout gets a receipt, and a new report shows the VAT per rate.',
    },
    text: {
      de: 'Pfand gehört steuerlich zum Entgelt und wird mit dem Satz der Ware versteuert, für die es erhoben wird. Unter „Pfand“ wählst du deshalb für jeden Pfand-Typ den Steuersatz, meist 19 %; für Becher zu Getränken und Teller zu Speisen legst du getrennte Typen an. Auf dem Kassenbon steht das Pfand als eigene Zeile und ist in der ausgewiesenen Mehrwertsteuer enthalten. Zahlst du an der Kasse Pfand aus, entsteht ein Beleg „Pfandrückgabe“ mit Belegnummer, den du druckst wie einen Kassenbon. In der Auswertung zeigt die neue Karte „Umsatzsteuer“ Ware, Pfand und Pfandrückgaben je Steuersatz, auch als CSV und PDF. Weist deine Organisation keine Umsatzsteuer aus, ändert sich nichts, und schon gebuchtes Pfand bleibt, wie es war.',
      en: 'For tax purposes a deposit is part of the price and is taxed at the rate of the goods it is charged for. Under "Deposit" you therefore choose a VAT rate for every deposit type, usually 19 %; for cups with drinks and plates with food you create separate types. On the receipt the deposit has its own line and is included in the VAT shown. When you pay out a deposit at the till, a "Deposit return" receipt with a receipt number is created, which you print like a sales receipt. In the reports the new "VAT" card shows goods, deposits and deposit returns per rate, also as CSV and PDF. If your organization does not charge VAT, nothing changes, and deposits already booked stay as they were.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Webhooks: OpenEOS meldet sich bei deinem System',
      en: 'Webhooks: OpenEOS notifies your system',
    },
    kurz: {
      de: 'Unter „Webhooks“ lässt du dir Bestellungen, Zahlungen und andere Ereignisse sofort an eine eigene Adresse schicken.',
      en: 'Under "Webhooks" you have orders, payments and other events sent straight to an address of your own.',
    },
    text: {
      de: 'Statt dass ein Skript immer wieder nachfragt, schickt OpenEOS jetzt selbst eine Nachricht, sobald etwas passiert: wenn eine Bestellung angelegt oder bezahlt wird, bei Erstattungen, Shop-Bestellungen und Pfandrückgaben, wenn eine Veranstaltung in die nächste Phase geht oder sich ein Produkt ändert. Als Admin richtest du unter Einstellungen → Organisation → Webhooks bis zu zehn Empfänger ein und wählst die Ereignisse aus. Jede Nachricht ist signiert, damit dein System prüfen kann, dass sie von OpenEOS kommt. Im Zustellprotokoll siehst du jeden Versuch und kannst ihn wiederholen; klappt die Zustellung einen Tag lang nicht, schaltet OpenEOS den Empfänger ab und schreibt dir. Gästedaten und Testbestellungen gehen nur mit, wenn du es einschaltest.',
      en: 'Instead of a script asking again and again, OpenEOS now sends a message itself as soon as something happens: when an order is created or paid, on refunds, shop orders and deposit returns, when an event moves to its next phase or a product changes. As an admin you set up to ten receivers under Settings → Organization → Webhooks and choose the events. Every message is signed so your system can check that it comes from OpenEOS. The delivery log shows every attempt and lets you repeat it; if delivery fails for a whole day, OpenEOS switches the receiver off and lets you know. Guest data and test orders are only included if you switch that on.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'API-Zugänge und KI-Agenten',
      en: 'API access and AI agents',
    },
    kurz: {
      de: 'Mit einem API-Token binden Skripte, Automatisierungen und KI-Agenten deine Organisation an; alle Endpunkte stehen in der API-Referenz.',
      en: 'With an API token, scripts, automations and AI agents connect to your organization; all endpoints are listed in the API reference.',
    },
    text: {
      de: 'Unter Einstellungen → Organisation → Zugänge legst du als Admin API-Tokens an, mit Namen, ausgewählten Rechten und auf Wunsch einem Ablaufdatum. Damit greifen Skripte und Automatisierungen auf Veranstaltungen, Produkte, Tische, Schichtpläne, Berichte und Bestellungen deiner Organisation zu. Über denselben Zugang verbindest du auch einen KI-Agenten, den du ohnehin nutzt: OpenEOS spricht MCP, und der Agent legt dann zum Beispiel Produkte an oder baut einen Schichtplan auf. Jede Änderung zeigt er dir erst als Vorschau, und alles landet im Protokoll. Kassieren, Zahlungen, Mitglieder und Löschen gehen nur in der App. Die API-Referenz und die Anleitung für Agenten findest du auf docs.openeos.de.',
      en: 'Under Settings → Organization → Access you as an admin create API tokens, with a name, selected permissions and an optional expiry date. Scripts and automations use them to access your organization’s events, products, tables, shift plans, reports and orders. The same access also connects an AI agent you already use: OpenEOS speaks MCP, and the agent can then, for example, create products or build a shift plan. It shows you every change as a preview first, and everything is logged. The till, payments, members and deleting only work in the app. The API reference and the guide for agents are on docs.openeos.de.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Cloud-TSE für Bargeld kommt in Kürze',
      en: 'Cloud TSE for cash coming soon',
    },
    kurz: {
      de: 'Für Bargeld in Deutschland haben wir die Cloud-TSE vorbereitet: ohne Hardware und automatisch zur Veranstaltung. Bis dahin nutzt du „Nur Bons“ oder „Bargeldlos“.',
      en: 'For cash in Germany we have prepared the Cloud TSE: no hardware and set up automatically for your event. Until then you use "Orders only" or "Cashless".',
    },
    text: {
      de: 'Wer in Deutschland über eine elektronische Kasse Bargeld annimmt, braucht eine zertifizierte TSE. Dafür haben wir die Cloud-TSE vorbereitet; in der App steht sie noch als „Bald verfügbar“ und kommt in Kürze. Hardware brauchst du dann keine: Schaltest du in „Alle Funktionen“ eine Veranstaltung frei, richtet OpenEOS die TSE rechtzeitig vor dem Verkaufsstart selbst ein und meldet sie zum Monatsende wieder ab, derzeit im Preis der Veranstaltung inklusive. Jeder Bon trägt dann die TSE-Angaben mit QR-Code, und für eine Kassen-Nachschau des Finanzamts lädst du den DSFinV-K- und den TSE-Export mit wenigen Klicks herunter. Bis die Cloud-TSE da ist, arbeitest du in Deutschland mit „Nur Bons“ oder „Bargeldlos“.',
      en: 'Anyone in Germany who takes cash through an electronic till needs a certified TSE. For this we have prepared the Cloud TSE; in the app it is still marked "Coming soon" and will arrive shortly. You will not need any hardware: when you activate an event in "All features", OpenEOS sets up the TSE in good time before sales start and deregisters it at the end of the month, currently included in the event price. Every receipt then carries the TSE details with a QR code, and for a cash audit by the tax office you download the DSFinV-K and TSE exports in a few clicks. Until the Cloud TSE is here, you work with "Orders only" or "Cashless" in Germany.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Kassenbuch für Wechselgeld und Kassensturz',
      en: 'Cash book for change and cash counts',
    },
    kurz: {
      de: 'Wo deine Kasse Bargeld annimmt, buchst du Anfangsbestand, Einlagen, Entnahmen und den Kassensturz und siehst den Soll-Bestand.',
      en: 'Where your till accepts cash, you book the opening balance, cash in, cash out and the cash count and see the expected balance.',
    },
    text: {
      de: 'Nimmt deine Organisation Bargeld an, findest du im Menü der Kasse jetzt das Kassenbuch. Dort buchst du zu Beginn das Wechselgeld als Anfangsbestand, zwischendurch Einlagen und Entnahmen, wenn Geld dazukommt oder in den Tresor geht, und am Ende den Kassensturz: Du gibst den gezählten Betrag ein, und die Kasse zeigt sofort die Differenz zum Soll-Bestand. Der Soll-Bestand gilt für die Schublade des jeweiligen Geräts und ergibt sich aus Anfangsbestand, Barverkäufen, Bar-Erstattungen, Pfand-Auszahlungen und deinen Buchungen. In der Verwaltung siehst du unter „Kassenbuch“ den Bestand eines Geschäftstags je Gerät und für die ganze Kasse. In „Nur Bons“ und „Bargeldlos“ ist der Menüpunkt ausgeblendet.',
      en: 'If your organization accepts cash, the till menu now has a cash book. There you book the change at the start as the opening balance, cash in and cash out in between when money is added or goes to the safe, and the cash count at the end: you enter the amount counted, and the till immediately shows the difference to the expected balance. The expected balance applies to the drawer of each device and is made up of the opening balance, cash sales, cash refunds, deposit payouts and your bookings. In the admin area "Cash book" shows the balance of a business day per device and for the whole till. In "Orders only" and "Cashless" the menu item is hidden.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Bestellungen als CSV exportieren',
      en: 'Export orders as CSV',
    },
    kurz: {
      de: 'In der Bestellübersicht filterst du nach Zeitraum und lädst genau die gefilterten Bestellungen oder Positionen als CSV herunter.',
      en: 'In the order list you filter by period and download exactly the filtered orders or items as CSV.',
    },
    text: {
      de: 'Die Bestellübersicht in der Verwaltung hat jetzt einen Zeitraum mit „Von“ und „Bis“, der für die Liste und die Kacheln darüber gilt. Über den Knopf „Als CSV exportieren“ lädst du genau das herunter, was deine Filter gerade zeigen, über alle Seiten hinweg: als „Bestellungen“ mit einer Zeile je Bestellung oder als „Positionen“ mit einer Zeile je Artikel, samt Einzelpreis und Steuersatz. Die Datei öffnest du direkt in Excel oder LibreOffice. Exportieren dürfen Admins und Mitglieder mit der Berechtigung „Bestellungen“.',
      en: 'The order list in the admin area now has a period with "From" and "To", which applies to the list and the tiles above it. The "Export as CSV" button downloads exactly what your filters currently show, across all pages: as "Orders" with one row per order or as "Items" with one row per item, including unit price and VAT rate. You open the file directly in Excel or LibreOffice. Admins and members with the "Orders" permission can export.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: '„Bedienung“ und „Gerät“ auf Bons',
      en: '"Waiter" and "Device" on tickets',
    },
    kurz: {
      de: 'Zwei neue Elemente im Bon-Editor drucken, wer die Bestellung aufgenommen hat und an welchem Gerät.',
      en: 'Two new elements in the ticket editor print who took the order and on which device.',
    },
    text: {
      de: 'Im Editor für Bon-Vorlagen findest du in der Gruppe „Bestellung“ die neuen Elemente „Bedienung“ und „Gerät“. „Bedienung“ druckt den Namen der Bedienung oder des Mitglieds, das die Bestellung gebucht hat, sonst den Namen des Geräts; „Gerät“ druckt immer das Gerät. Beschriftung, Ausrichtung, Fett und Groß stellst du ein wie bei den anderen Elementen, und die Zeile erscheint nur, wenn es einen Namen gibt. Der Standard-Küchenbon zeigt die Bedienung unter der Uhrzeit, Kassenbons für Gäste bleiben ohne Namen. Deine gespeicherten Vorlagen ändern sich nicht. Danke an Bier57 für die Idee und die erste Umsetzung!',
      en: 'In the ticket template editor the "Order" group has two new elements, "Waiter" and "Device". "Waiter" prints the name of the server or member who booked the order, otherwise the name of the device; "Device" always prints the device. You set label, alignment, bold and large as for the other elements, and the line only appears if there is a name. The default kitchen ticket shows the waiter below the time, while guest receipts stay without names. Your saved templates do not change. Thanks to Bier57 for the idea and the first implementation!',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Konto und Organisation selbst löschen',
      en: 'Delete your account and organization yourself',
    },
    kurz: {
      de: 'Konto oder Organisation löschst du jetzt selbst; 30 Tage lang kannst du noch alles exportieren oder die Löschung abbrechen.',
      en: 'You now delete your account or organization yourself; for 30 days you can still export everything or cancel the deletion.',
    },
    text: {
      de: 'In deinen persönlichen Einstellungen unter „Konto“ löschst du dein Konto, als Admin unter Einstellungen → Organisation → Allgemein die ganze Organisation. Eine gelöschte Organisation bleibt danach 30 Tage lang zum Lesen da: Ein Hinweis nennt das Datum der endgültigen Löschung, und bis dahin exportierst du Auswertungen, Bestellungen und Kassendaten. E-Mails erinnern dich vorher, und mit „Löschung abbrechen“ holst du alles zurück. Bist du einziges Mitglied einer Organisation, geht sie mit deinem Konto mit, ebenfalls erst nach 30 Tagen. TSE-Daten und Kassenabschlüsse bleiben die vorgeschriebenen zehn Jahre aufbewahrt. Unter „Konto“ schaltest du außerdem jederzeit ein oder aus, ob du Neuigkeiten per E-Mail bekommst.',
      en: 'In your personal settings under "Account" you delete your account, and as an admin under Settings → Organization → General the whole organization. A deleted organization then stays available read-only for 30 days: a notice shows the date of the final deletion, and until then you export reports, orders and till data. E-mails remind you beforehand, and "Cancel deletion" brings everything back. If you are the only member of an organization, it goes along with your account, also only after 30 days. TSE data and cash point closings are kept for the required ten years. Under "Account" you can also switch on or off at any time whether you get news by e-mail.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'neu',
    titel: {
      de: 'Notfall-Support am Veranstaltungstag',
      en: 'Emergency support on event days',
    },
    kurz: {
      de: 'Hast du eine Veranstaltung gebucht, bekommst du für kritische Störungen eine Telefonnummer, an der Kasse direkt zum Anrufen.',
      en: 'Once you have booked an event, you get a phone number for critical problems, which you can call straight from the till.',
    },
    text: {
      de: 'Fällt am Festtag die Kasse aus und es gibt keinen Umweg, hilft dir jetzt eine Telefonnummer weiter. Sobald deine Organisation eine Veranstaltung gebucht hat, steht die Nummer unter „Support“, in der Buchungsbestätigung und, solange die Veranstaltung geplant ist oder läuft, im Dashboard und bei den Veranstaltungen. An der Kasse findest du sie während des echten Verkaufs im Menü unter „Notfall-Support“ und rufst auf Tablet oder Handy direkt an. Die Nummer ist nur für Störungen gedacht, die deinen Verkauf stoppen; alles andere schreibst du wie gewohnt in den Support-Chat oder per E-Mail. Im Testmodus gibt es keinen Notfall-Support.',
      en: 'If the till fails on the day of your event and there is no way around it, a phone number now helps. As soon as your organization has booked an event, the number is shown under "Support", in the booking confirmation and, while the event is planned or running, on the dashboard and with the events. At the till you find it in the menu under "Emergency support" during real sales and call it directly from a tablet or phone. The number is only meant for problems that stop your sales; everything else goes to the support chat or by e-mail as usual. There is no emergency support in test mode.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Buchen mit Zusammenfassung',
      en: 'Booking with a summary',
    },
    kurz: {
      de: 'Vor dem Bezahlen siehst du alles auf einen Blick und buchst mit „Kostenpflichtig buchen“; fehlende Rechnungsangaben fragt der Dialog ab.',
      en: 'Before paying you see everything at a glance and book with "Book with obligation to pay"; the dialog asks for missing billing details.',
    },
    text: {
      de: 'Beim Freischalten einer Veranstaltung zeigt der letzte Schritt jetzt eine Zusammenfassung: Veranstaltung, Termine, berechnete Veranstaltungstage, Leistung und Preis mit dem Hinweis zur Umsatzsteuer, dazu ein Link zu den AGB. Gebucht wird mit „Kostenpflichtig buchen“. Bei der Registrierung fragen wir weiterhin keine Rechnungsdaten ab. Fehlen beim ersten Kauf der offizielle Name oder die Rechnungsanschrift deiner Organisation, fragt der Dialog sie in einem kurzen Schritt ab und speichert sie bei der Organisation; beim nächsten Kauf ist alles schon da. Ändern kannst du die Angaben unter Einstellungen → Organisation.',
      en: 'When you activate an event, the last step now shows a summary: event, dates, event days charged, service and price with the VAT note, plus a link to the terms. You book with "Book with obligation to pay". We still do not ask for billing details when you register. If your organization’s official name or billing address is missing at the first purchase, the dialog asks for them in a short step and saves them with the organization; at the next purchase everything is already there. You change the details under Settings → Organization.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Höchstzahlen für Organisationen und Mitglieder',
      en: 'Limits for organizations and members',
    },
    kurz: {
      de: 'Ein Konto kann in bis zu fünf Organisationen sein, eine Organisation hat Platz für zehn Mitglieder; der Support hebt das bei Bedarf an.',
      en: 'An account can be in up to five organizations and an organization has room for ten members; support raises this if you need more.',
    },
    text: {
      de: 'Auf app.openeos.de gelten jetzt Höchstzahlen: Ein Konto kann Mitglied in bis zu fünf Organisationen sein, und eine Organisation hat Platz für zehn Mitglieder, offene Einladungen eingerechnet. Neben „Mitglied einladen“ siehst du, wie viele Plätze belegt sind. Ist alles voll, ist der Knopf ausgegraut, und dasselbe gilt für „Neue Organisation“. Helfer aus Schichtplänen und Bedienungen zählen nicht mit. Brauchst du mehr, schreib dem Support, dann heben wir die Grenze für dich an.',
      en: 'On app.openeos.de there are now limits: an account can be a member of up to five organizations, and an organization has room for ten members, open invitations included. Next to "Invite member" you see how many places are taken. When everything is full the button is greyed out, and the same applies to "New organization". Helpers from shift plans and servers do not count. If you need more, write to support and we raise the limit for you.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'Aufgeräumte Einstellungen, verschlüsselte Zugangsdaten',
      en: 'Tidier settings, encrypted credentials',
    },
    kurz: {
      de: 'Alle Karten in den Einstellungen sehen gleich aus, und die Zugangsdaten für SumUp liegen verschlüsselt.',
      en: 'All cards in the settings look the same, and the credentials for SumUp are stored encrypted.',
    },
    text: {
      de: 'Jede Karte in den Einstellungen hat jetzt denselben Kopf mit Symbol, Titel und einer kurzen Erklärung, in den persönlichen Einstellungen wie in der Organisation, am Handy wie am PC. So findest du schneller, was du suchst. Unsichtbar, aber wichtig: Die Zugangsdaten für SumUp speichert OpenEOS jetzt verschlüsselt. In der Oberfläche siehst du wie bisher nur die letzten vier Zeichen, und an deinen Einstellungen musst du nichts ändern.',
      en: 'Every card in the settings now has the same header with an icon, a title and a short explanation, in your personal settings as well as in the organization, on the phone as on the PC. That way you find what you are looking for faster. Invisible but important: OpenEOS now stores your SumUp credentials encrypted. The interface still only shows the last four characters, and you do not need to change anything in your settings.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'verbessert',
    titel: {
      de: 'PayPal-Anbindung entfernt',
      en: 'PayPal connection removed',
    },
    kurz: {
      de: 'PayPal-Anbindung entfernt – Online-Zahlungen laufen über SumUp Online.',
      en: 'PayPal connection removed – online payments run via SumUp Online.',
    },
    text: {
      de: 'PayPal-Anbindung entfernt – Online-Zahlungen laufen über SumUp Online. Im Online-Shop und bei der Bestellung per QR-Code am Tisch bezahlen deine Gäste mit Karte, Google Pay oder Apple Pay über SumUp. Gespeicherte PayPal-Zugangsdaten hat OpenEOS gelöscht. Frühere PayPal-Zahlungen bleiben in Bestellungen, Berichten, Exporten und im DSFinV-K-Export unverändert erhalten; erstattest du eine davon, erstattest du sie selbst bei PayPal und buchst sie in OpenEOS als „manuell erstattet“.',
      en: 'PayPal connection removed – online payments run via SumUp Online. In the online shop and when ordering via the QR code at the table, your guests pay by card, Google Pay or Apple Pay via SumUp. OpenEOS has deleted stored PayPal credentials. Earlier PayPal payments stay unchanged in orders, reports, exports and the DSFinV-K export; if you refund one of them, you refund it yourself at PayPal and record it in OpenEOS as "refunded manually".',
    },
  },
  {
    datum: '2026-11-19',
    art: 'behoben',
    titel: {
      de: 'Bonzeilen, Kategorien und Rechnungshinweis',
      en: 'Receipt lines, categories and invoice note',
    },
    kurz: {
      de: 'Bons passen wieder in die Zeile, Kategorien mit gelöschten Produkten lassen sich löschen, und Rechnungen per Karte tragen den Hinweis nach § 19 UStG.',
      en: 'Receipts fit their lines again, categories with deleted products can be deleted, and card-paid invoices carry the § 19 UStG note.',
    },
    text: {
      de: 'Auf 80-mm-Druckern rutschte bei Kassen- und Bestellbons das letzte Zeichen einer Artikelzeile in die nächste Zeile, auf 58-mm-Druckern liefen lange Namen und TSE-Angaben über den Rand. Jetzt steht der Betrag rechtsbündig, lange Namen brechen sauber um, und alles passt zur Papierbreite. Eine Kategorie ließ sich nicht löschen, wenn darin einmal gelöschte Produkte lagen; das geht jetzt, und hat sie noch Produkte, sagt OpenEOS dir das. Außerdem fehlte auf Rechnungen für Freischaltungen per Karte oder Lastschrift der Hinweis, dass nach § 19 UStG keine Umsatzsteuer berechnet wird. Er steht jetzt auf allen Rechnungen.',
      en: 'On 80 mm printers the last character of an item line on receipts and order tickets slipped onto the next line, and on 58 mm printers long names and TSE details ran over the edge. Now the amount is right-aligned, long names wrap cleanly and everything fits the paper width. A category could not be deleted if it contained products that had been deleted before; that works now, and if it still has products, OpenEOS tells you. Invoices for activations paid by card or direct debit were also missing the note that no VAT is charged under § 19 UStG. It is now on all invoices.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'behoben',
    titel: {
      de: 'Trinkgeld, Servicegebühr und Küchenbons bei TSE-Ausfall',
      en: 'Tips, service fee and kitchen tickets during a TSE outage',
    },
    kurz: {
      de: 'Trinkgeld steht nur noch auf dem Teilbeleg, mit dem es gegeben wurde, die Servicegebühr des Shops ist eine eigene Zeile, und bei einem TSE-Ausfall kommen Küchenbons schneller.',
      en: 'Tips now only appear on the partial receipt they were given with, the shop service fee is its own line, and kitchen tickets come faster during a TSE outage.',
    },
    text: {
      de: 'Bei geteilten Rechnungen stand das Trinkgeld auf jedem Teilbeleg – jetzt nur auf dem, mit dessen Zahlung es gegeben wurde. Die Servicegebühr deines Shops steht auf Bon und digitalem Beleg als eigene Zeile „Servicegebühr“ und wird als eigene Leistung mit 19 % versteuert; bisher wurde sie still dem Steuersatz mit dem größten Warenanteil zugeschlagen. Kassenbeleg, DSFinV-K-Export und Umsatzsteuer-Bericht zeigen sie genauso; als Kleinunternehmer bleibt es beim Hinweis nach § 19 UStG. Ist die TSE gerade ausgefallen, wartet die Kasse vor dem Küchenbon nicht mehr bis zu acht Sekunden auf die Absicherung der Bestellung, sondern höchstens anderthalb; der Küchenbon kommt dann mit dem Vermerk „TSE-Ausfall“. Sobald die TSE wieder signiert, gilt wieder das normale Zeitlimit.',
      en: 'With split bills the tip was printed on every partial receipt – now only on the one whose payment carried it. Your shop’s service fee appears on the printed and the digital receipt as its own line "Service fee" and is taxed as a service of its own at 19 %; until now it was silently added to the VAT rate with the largest share of goods. The signed receipt, the DSFinV-K export and the VAT report show it the same way; small businesses keep the § 19 UStG note. While the TSE is down, the till no longer waits up to eight seconds to secure an order before the kitchen ticket, but at most one and a half; the kitchen ticket then carries a "TSE outage" note. As soon as the TSE signs again, the normal time limit applies again.',
    },
  },
  {
    datum: '2026-11-19',
    art: 'behoben',
    titel: {
      de: 'Kartenzahlung bei QR-Bestellungen am Tisch',
      en: 'Card payments for QR orders at the table',
    },
    kurz: {
      de: 'Bezahlen Gäste ihre QR-Bestellung mit Karte, Google Pay oder Apple Pay, wird die Zahlung jetzt gebucht, abgesichert und die Bestellung geht in die Küche.',
      en: 'When guests pay their QR order by card, Google Pay or Apple Pay, the payment is now booked and secured, and the order goes to the kitchen.',
    },
    text: {
      de: 'Bei Bestellungen über den QR-Code am Tisch blieb eine Zahlung mit Karte (SumUp), Google Pay oder Apple Pay auf „offen“ hängen: Das Geld war beim Gast abgebucht, aber die Bestellung wurde nicht als bezahlt markiert, nicht von der TSE abgesichert, und Küchen- und Kassenbon kamen nicht. Jetzt fragt OpenEOS bei SumUp nach, sobald SumUp die Zahlung meldet, der Gast zurückkommt oder seine Bestellung ansieht – spätestens nach wenigen Minuten. Bestätigt SumUp die Zahlung, wird sie genau einmal gebucht: Bestellung bezahlt, Kassenbeleg mit TSE-Signatur, dann Küchen- und Kassenbon.',
      en: 'For orders via the QR code at the table, a payment by card (SumUp), Google Pay or Apple Pay got stuck on "pending": the guest had been charged, but the order was not marked as paid, not secured by the TSE, and neither kitchen ticket nor receipt came. Now OpenEOS checks with SumUp as soon as SumUp reports the payment, the guest returns or looks at the order – within a few minutes at the latest. Once SumUp confirms the payment it is booked exactly once: order paid, receipt with TSE signature, then kitchen ticket and receipt.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'neu',
    titel: {
      de: 'Eigene Drucker statt Miete',
      en: 'Your own printers instead of rentals',
    },
    kurz: {
      de: 'Ein kleiner Drucker-Agent auf einem PC oder Raspberry Pi findet deine USB- und Netzwerkdrucker von selbst; die Hardware-Vermietung gibt es nicht mehr.',
      en: 'A small printer agent on a PC or Raspberry Pi finds your USB and network printers by itself; hardware rental is gone.',
    },
    text: {
      de: 'Bons druckst du jetzt auf deinen eigenen Bondruckern. Dafür läuft auf einem Windows- oder Linux-PC in deinem Netz, auch auf einem Raspberry Pi, der Drucker-Agent: ein kleines Programm, das angeschlossene USB-Drucker und Netzwerkdrucker von selbst findet und bei OpenEOS meldet. Unter „Drucker“ verbindest du den Agent mit dem sechsstelligen Code, den er beim Start anzeigt, übernimmst die gefundenen Drucker mit einem Klick und schickst einen Testdruck. Welcher Drucker Kassenbons und welcher Küchenbons bekommt, stellst du wie gewohnt in der Web-App ein, am PC gibt es nichts weiter zu konfigurieren. Die Vermietung von Druckern und Geräten bieten wir nicht mehr an. Eine Schritt-für-Schritt-Anleitung findest du in der Dokumentation auf docs.openeos.de unter „Drucker“.',
      en: 'You now print receipts on your own receipt printers. The printer agent, a small program, runs on a Windows or Linux PC in your network, a Raspberry Pi works too. It finds connected USB printers and network printers by itself and reports them to OpenEOS. Under "Printers" you connect the agent with the six-digit code it shows on start, adopt the printers it found with one click and send a test print. Which printer gets receipts and which gets kitchen tickets is set up in the web app as before; there is nothing left to configure on the PC. We no longer rent out printers or other hardware. A step-by-step guide is in the documentation on docs.openeos.de under "Printers".',
    },
  },
  {
    datum: '2026-10-29',
    art: 'neu',
    titel: {
      de: 'Bargeldloser Modus',
      en: 'Cashless mode',
    },
    kurz: {
      de: 'Ein Schalter in den Zahlungseinstellungen sperrt Bargeld an Kasse, Erstattung und Pfand; Karte und Online bleiben.',
      en: 'A switch in the payment settings blocks cash at the till, for refunds and for deposits; card and online stay.',
    },
    text: {
      de: 'In den Zahlungseinstellungen deiner Organisation gibt es den neuen Schalter „Bargeldloser Modus“. Ist er an, nimmt keine Kasse mehr Bargeld an, Erstattungen gehen nur auf die ursprüngliche Karten- oder Online-Zahlung zurück, zurückgegebenes Pfand wird nicht bar ausgezahlt, sondern mit neuem Pfand verrechnet, und die Kassenlade bleibt zu. Karten- und Online-Zahlungen laufen weiter wie bisher. Ein Hinweis erklärt, warum das wichtig ist: Wer über eine elektronische Kasse Bargeld annimmt, braucht in Deutschland eine zertifizierte TSE, ohne Bargeld nicht. Willst du Bargeld wieder erlauben, fragt OpenEOS vorher nach, und jede Änderung steht mit Datum im Verlauf. Mehr dazu in den FAQ auf openeos.de.',
      en: 'The payment settings of your organization now have a "Cashless mode" switch. When it is on, no till accepts cash any more, refunds only go back to the original card or online payment, returned deposits are not paid out in cash but offset against new deposits, and the cash drawer stays closed. Card and online payments keep working as before. A note explains why it matters: in Germany, anyone taking cash through an electronic till needs a certified TSE, without cash you do not. If you want to allow cash again, OpenEOS asks you to confirm first, and every change is listed with its date in the history. Read more in the FAQ on openeos.de.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'neu',
    titel: {
      de: 'Bestellverlauf mit Storno und Erstattung',
      en: 'Order history with cancellation and refunds',
    },
    kurz: {
      de: 'Im Verlauf der Kasse stornierst du einzelne Positionen, erstattest teilweise oder ganz und druckst den Gegenbeleg.',
      en: 'In the till history you cancel single items, refund part or all of an order and print the counter-receipt.',
    },
    text: {
      de: 'Der Verlauf an der Kasse zeigt jede Bestellung mit einem klaren Status und lässt sich nach Zeitraum, Zahlart und Status filtern. Öffnest du eine Bestellung, kannst du einzelne Positionen stornieren oder den Betrag teilweise oder ganz erstatten, auch bei Kartenzahlungen über SumUp geht das Geld direkt zurück auf die Karte. Zu jeder Erstattung druckt OpenEOS einen Gegenbeleg, und die Küche bekommt bei stornierten Speisen einen Stornobon. In der Verwaltung findest du dieselben Möglichkeiten in der Bestellübersicht; dort siehst du jetzt auch die Zahlart jeder Bestellung, und stornierte Positionen sind durchgestrichen.',
      en: 'The till history shows every order with one clear status and can be filtered by period, payment method and status. Open an order to cancel single items or refund part or all of the amount; for card payments via SumUp the money goes straight back to the card. OpenEOS prints a counter-receipt for every refund, and the kitchen gets a cancellation ticket for cancelled dishes. In the admin area the order list offers the same options; it now also shows the payment method of every order, and cancelled items are struck through.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'verbessert',
    titel: {
      de: 'Rechnung direkt vom Zahlungsdienst',
      en: 'Invoices straight from the payment service',
    },
    kurz: {
      de: 'Bei „Auf Rechnung“ kommt die Rechnung per E-Mail mit Zahlseite und PDF, Erinnerungen laufen automatisch, bei Storno gibt es eine Gutschrift.',
      en: 'With "Pay by invoice" the invoice arrives by e-mail with a payment page and PDF, reminders run automatically, and a cancellation issues a credit note.',
    },
    text: {
      de: 'Schaltest du eine Veranstaltung „auf Rechnung“ frei, kommt die Rechnung jetzt direkt von unserem Zahlungsdienst per E-Mail, mit PDF und einem Link zur Zahlseite, auf der du per Überweisung oder Karte bezahlst. Ist die Rechnung nach der Frist noch offen, erinnert dich der Zahlungsdienst von selbst. Stornierst du die Freischaltung oder erstatten wir einen Betrag, bekommst du automatisch eine Gutschrift. Alle Rechnungen und Gutschriften deiner Organisation findest du unter „Abrechnung“.',
      en: 'If you activate an event "by invoice", the invoice now comes straight from our payment service by e-mail, with a PDF and a link to a payment page where you pay by bank transfer or card. If the invoice is still open after the due date, the payment service reminds you automatically. If you cancel the activation or we refund an amount, you automatically receive a credit note. All invoices and credit notes of your organization are listed under "Billing".',
    },
  },
  {
    datum: '2026-10-29',
    art: 'neu',
    titel: {
      de: 'Kostenlos stornieren bis 7 Tage vor Beginn',
      en: 'Free cancellation up to 7 days before the start',
    },
    kurz: {
      de: 'Eine bezahlte Freischaltung stornierst du bis sieben Tage vor Beginn selbst, das Geld kommt zurück.',
      en: 'Cancel a paid activation yourself up to seven days before the start and get your money back.',
    },
    text: {
      de: 'Fällt eine Veranstaltung aus, musst du nicht mehr beim Support anfragen: In der Veranstaltung siehst du deine Freischaltung und stornierst sie bis sieben Tage vor Beginn selbst, kostenlos. Der Betrag geht auf dem Zahlungsweg zurück, mit dem du bezahlt hast, bei Rechnungen als Gutschrift. Bis wann das geht, steht direkt neben der Freischaltung. Beginnt die Veranstaltung in weniger als sieben Tagen, sagt dir OpenEOS das schon vor dem Bezahlen.',
      en: 'If an event is called off, you no longer need to ask support: in the event you see your activation and cancel it yourself up to seven days before the start, free of charge. The amount goes back the way you paid, for invoices as a credit note. The deadline is shown right next to the activation. If the event starts in less than seven days, OpenEOS tells you before you pay.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'verbessert',
    titel: {
      de: 'Ein Veranstaltungstag geht von 6 bis 6 Uhr',
      en: 'An event day runs from 6 am to 6 am',
    },
    kurz: {
      de: 'Für die Abrechnung endet ein Tag erst um 6 Uhr morgens, eine Nacht bis 3 Uhr zählt als ein Tag.',
      en: 'For billing a day only ends at 6 in the morning, so a night until 3 am counts as one day.',
    },
    text: {
      de: 'Bisher zählte eine Veranstaltung, die über Mitternacht ging, als zwei Tage. Jetzt läuft ein Veranstaltungstag für die Abrechnung von 6 Uhr morgens bis 6 Uhr am nächsten Morgen. Ein Fest von 18 bis 3 Uhr ist damit ein Tag, ein Wochenende von Freitagabend bis Sonntagfrüh zwei. Beim Freischalten siehst du, wie viele Tage berechnet werden, und auf der Preisseite ist die Regel erklärt.',
      en: 'Until now an event that ran past midnight counted as two days. For billing, an event day now runs from 6 in the morning to 6 the next morning. A party from 6 pm to 3 am is therefore one day, a weekend from Friday evening to Sunday morning is two. When activating you see how many days are charged, and the rule is explained on the pricing page.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'neu',
    titel: {
      de: 'Impressum und Datenschutz deines Vereins',
      en: 'Your club’s imprint and privacy notice',
    },
    kurz: {
      de: 'Online-Shop und Helferseiten zeigen die rechtlichen Angaben deines Vereins, eingetragen in der Organisation.',
      en: 'The online shop and helper pages show your club’s legal information, entered in the organization.',
    },
    text: {
      de: 'Dein Online-Shop und die Seiten, auf denen sich Helfer für Schichten eintragen, sind öffentlich, und dafür ist dein Verein verantwortlich. In der Organisation trägst du deshalb jetzt Impressum und Datenschutzerklärung deines Vereins ein. Beide erscheinen im Fuß des Shops und der Helferseiten, getrennt von den Angaben zu OpenEOS selbst. Solange nichts eingetragen ist, weist OpenEOS dich in der Organisation darauf hin.',
      en: 'Your online shop and the pages where helpers sign up for shifts are public, and your club is responsible for them. That is why you now enter your club’s imprint and privacy notice in the organization. Both appear in the footer of the shop and the helper pages, separate from the details about OpenEOS itself. As long as nothing is entered, OpenEOS reminds you in the organization.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'verbessert',
    titel: {
      de: 'Keine echte Kartenzahlung im Testmodus',
      en: 'No real card payments in test mode',
    },
    kurz: {
      de: 'Solange eine Veranstaltung im Testmodus ist, löst die Kasse keine Zahlung auf dem SumUp-Lesegerät aus.',
      en: 'While an event is in test mode, the till does not trigger a payment on the SumUp card reader.',
    },
    text: {
      de: 'Im Testmodus probierst du die Kasse aus, und dabei soll niemand versehentlich seine Karte belasten. Die Kasse spricht das SumUp-Lesegerät deshalb erst an, wenn die Veranstaltung freigeschaltet ist; vorher ist die Kartenzahlung im Kassieren-Blatt ausgegraut und mit einem Hinweis versehen. Bar und die übrigen Zahlarten kannst du im Testmodus wie gewohnt durchspielen.',
      en: 'In test mode you try out the till, and nobody should accidentally have their card charged while doing so. The till therefore only talks to the SumUp card reader once the event is activated; before that, card payment is greyed out in the checkout sheet with a note. Cash and the other payment methods can be rehearsed in test mode as usual.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'verbessert',
    titel: {
      de: 'Produkt- und Kategorieberichte netto',
      en: 'Net product and category reports',
    },
    kurz: {
      de: 'Die Berichte je Produkt und Kategorie rechnen jetzt netto und passen zum Nettoumsatz der Veranstaltung.',
      en: 'The reports per product and category are now net and match the net revenue of the event.',
    },
    text: {
      de: 'Die Berichte je Produkt und je Kategorie zeigten bisher Bruttobeträge, der Umsatz der Veranstaltung aber netto, und beides ließ sich nicht zusammenbringen. Jetzt rechnen alle drei netto: Die Summen der Produkt- und Kategorieberichte ergeben zusammen genau den Nettoumsatz, Rabatte und Pfand sind dabei berücksichtigt. Ein Hinweis über der Tabelle erinnert daran, dass die Zahlen ohne Mehrwertsteuer sind.',
      en: 'The reports per product and per category used to show gross amounts while the event revenue was net, and the two could not be reconciled. Now all three are net: the totals of the product and category reports add up exactly to the net revenue, with discounts and deposits taken into account. A note above the table reminds you that the figures exclude VAT.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'verbessert',
    titel: {
      de: 'Offener Quellcode unter einer Lizenz',
      en: 'Open source under one licence',
    },
    kurz: {
      de: 'OpenEOS steht komplett unter der AGPL, und in jeder Oberfläche führt ein Link zum Quellcode.',
      en: 'OpenEOS is fully licensed under the AGPL, and every interface links to the source code.',
    },
    text: {
      de: 'Alle Teile von OpenEOS, von der Kasse über den Online-Shop bis zur Dokumentation, stehen jetzt unter derselben freien Lizenz, der GNU AGPL. Du darfst OpenEOS also selbst betreiben, anpassen und weitergeben, solange du Änderungen ebenfalls offenlegst. Im Fuß jeder Oberfläche findest du einen Link zum Quellcode und eine Übersicht der verwendeten Bausteine anderer Projekte.',
      en: 'All parts of OpenEOS, from the till and the online shop to the documentation, are now under the same free licence, the GNU AGPL. You may run OpenEOS yourself, adapt it and pass it on, as long as you publish your changes too. The footer of every interface links to the source code and to an overview of the building blocks from other projects we use.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'verbessert',
    titel: {
      de: 'Updates ohne Unterbrechung',
      en: 'Updates without interruption',
    },
    kurz: {
      de: 'Neue Versionen gehen in Betrieb, ohne dass die Kasse zwischendurch aussetzt.',
      en: 'New versions go live without the till pausing in between.',
    },
    text: {
      de: 'Bisher konnte eine Kasse während eines Updates für ein paar Sekunden keine Verbindung bekommen. Jetzt läuft die neue Version erst an und wird geprüft, bevor die alte abgeschaltet wird. Für dich heißt das: Updates passieren im Hintergrund, auch mitten in einer Veranstaltung, und die Kasse merkt davon nichts.',
      en: 'Until now a till could lose its connection for a few seconds during an update. Now the new version starts up and is checked before the old one is switched off. For you that means updates happen in the background, even in the middle of an event, and the till does not notice.',
    },
  },
  {
    datum: '2026-10-29',
    art: 'behoben',
    titel: {
      de: 'Kassenlade und nachgelieferte Küchenbons',
      en: 'Cash drawer and re-sent kitchen tickets',
    },
    kurz: {
      de: 'Die Kassenlade öffnet nur noch, wenn eine eingerichtet ist; nach einem Verbindungsabbruch nachgedruckte Küchenbons sehen richtig aus.',
      en: 'The cash drawer only opens if one is set up; kitchen tickets reprinted after a lost connection look right again.',
    },
    text: {
      de: 'Die Kasse versuchte bei jeder Barzahlung, eine Kassenlade zu öffnen, auch wenn an dem Gerät keine eingerichtet war, und meldete dann einen Fehler. Jetzt passiert das nur noch, wenn das Gerät eine Kassenlade hat. Außerdem wurden Küchenbons, die nach einem kurzen Verbindungsabbruch des Druckers nachgeliefert wurden, mit der falschen Vorlage gedruckt und kamen leer oder gar nicht an. Sie werden jetzt genau so gedruckt wie beim ersten Mal.',
      en: 'The till tried to open a cash drawer on every cash payment, even on devices without one, and then reported an error. Now it only does so if the device has a cash drawer. Kitchen tickets that were re-sent after a short loss of connection to the printer were also printed with the wrong template and arrived blank or not at all. They are now printed exactly as the first time.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Die neue Kasse',
      en: 'The new till',
    },
    kurz: {
      de: 'Neues Design mit farbigen Kategorien, Favoriten, Suche, Hell/Dunkel und einem Kassieren-Blatt für alles.',
      en: 'A new design with coloured categories, favourites, search, light/dark and one checkout sheet for everything.',
    },
    text: {
      de: 'Die Kasse ist von Grund auf neu gestaltet. Kategorien stehen mit eigener Farbe und eigenem Icon in einer Leiste, ganz oben findest du deine Favoriten, und über die Lupe suchst du jeden Artikel direkt. Bar, Karte, Rabatt, Pfand und „Rechnung teilen“ erledigst du in einem Kassieren-Blatt. Blätter schließt du, indem du sie nach unten wischst. Über das Menü (drei Striche oben) stellst du Hell, Dunkel oder System für dieses Gerät ein. Im Testmodus zeigt ein schmaler Streifen unter dem Kopf, dass die Bestellungen beim Freischalten gelöscht werden.',
      en: 'The till has been redesigned from the ground up. Categories sit in a bar with their own colour and icon, your favourites are at the top, and the magnifier lets you search for any item directly. Cash, card, discount, deposit and "Split bill" are all handled in one checkout sheet. Sheets close when you swipe them down. The menu (three lines at the top) lets you choose light, dark or system for this device. In test mode a slim strip below the header reminds you that orders will be deleted on activation.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Tische und Tischplan',
      en: 'Tables and floor plan',
    },
    kurz: {
      de: 'Lege Bereiche und Tische an und zeichne einen Tischplan mit Wänden, Raumform und Zonen.',
      en: 'Create areas and tables and draw a floor plan with walls, room shape and zones.',
    },
    text: {
      de: 'Unter „Tische“ legst du Bereiche wie Saal oder Terrasse an und darin deine Tische, einzeln oder als ganze Serie (zum Beispiel A1 bis A20). Im Tischplan-Editor ziehst du die Tische an ihren Platz, zeichnest Wände als Linienzug, passt die Raumform an und markierst Zonen wie Küche, Bar/Theke oder gesperrte Flächen. Liegt ein Tisch außerhalb des Raums oder in einer gesperrten Zone, weist dich der Editor darauf hin. In der Veranstaltung legst du fest, ob mit festen Tischen oder freien Tischnummern gearbeitet wird.',
      en: 'Under "Tables" you create areas such as a hall or terrace and the tables in them, one by one or as a whole series (for example A1 to A20). In the floor plan editor you drag tables into place, draw walls as lines, adjust the room shape and mark zones such as kitchen, bar/counter or blocked areas. If a table lies outside the room or in a blocked zone, the editor tells you. In the event you choose whether to work with fixed tables or free table numbers.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Kassieren am Tisch',
      en: 'Table service at the till',
    },
    kurz: {
      de: 'Tisch öffnen, offene Tische im Blick, Tisch wechseln und den ganzen Tisch auf einmal kassieren.',
      en: 'Open a table, keep an eye on open tables, switch tables and settle a whole table at once.',
    },
    text: {
      de: 'Mit Tischbetrieb startet die Kasse mit „Tisch öffnen“: per Nummer, aus einer Liste oder direkt auf dem Tischplan. Welche Ansicht eine Kasse zeigt, stellst du je Gerät ein. Die Leiste „Offene Tische“ zeigt, wo noch etwas offen ist und wo ein Gast wartet oder Essen fertig zum Servieren ist; mit „Serviert“ hakst du es ab. Über die Tischanzeige wechselst du den Tisch, der angefangene Warenkorb wird dabei geparkt oder mitgenommen. Beim Kassieren zahlst du alle offenen Bestellungen des Tisches in einem Schritt. Alle Kassen sind dabei live auf demselben Stand.',
      en: 'With table service the till starts with "Open table": by number, from a list or right on the floor plan. You choose per device which view a till shows. The "Open tables" bar shows where something is still open and where a guest is waiting or food is ready to serve; "Served" ticks it off. Tapping the table lets you switch tables, and the cart you started is parked or taken along. At checkout you settle all open orders of the table in one step. All tills stay in sync live.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Integrationen für deine Organisation einschalten',
      en: 'Switch on integrations for your organization',
    },
    kurz: {
      de: 'Ein Katalog zeigt alle Integrationen; SumUp schaltest du pro Organisation ein und aus.',
      en: 'A catalog shows all integrations; you switch SumUp on and off per organization.',
    },
    text: {
      de: 'Unter „Integrationen“ findest du jetzt einen Katalog mit allen Anbindungen, jeweils mit Beschreibung und Bildern. Admins schalten eine Integration für die Organisation ein oder aus, eingerichtet wird sie auf ihrer eigenen Seite. Kartenzahlung mit SumUp erscheint an der Kasse erst, wenn die Integration eingeschaltet ist. Hinterlegte Zugangsdaten bleiben beim Ausschalten erhalten.',
      en: 'Under "Integrations" you now find a catalog of all connections, each with a description and pictures. Admins switch an integration on or off for the organization and set it up on its own page. Card payment with SumUp only appears at the till once the integration is switched on. Stored credentials are kept when you switch it off.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Produkt-Icons und farbige Kategorien',
      en: 'Product icons and coloured categories',
    },
    kurz: {
      de: 'Wähle für Produkte ein Kassen-Icon statt eines Fotos und gib Kategorien Icon und Farbe.',
      en: 'Pick a till icon for products instead of a photo and give categories an icon and colour.',
    },
    text: {
      de: 'Für jedes Produkt kannst du aus einer Sammlung von Kassen-Icons wählen, zum Beispiel Pils, Pommes oder Bratwurst, statt ein Foto hochzuladen. Kategorien bekommen ein Icon und eine Farbe; beides siehst du an der Kasse in der Kategorieleiste und bei Produkten ohne eigenes Bild.',
      en: 'For every product you can choose from a collection of till icons, such as beer, fries or sausage, instead of uploading a photo. Categories get an icon and a colour; you see both at the till in the category bar and on products without their own picture.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Stationsanzeige mit Fertig-Rückmeldung',
      en: 'Station display shows what is ready',
    },
    kurz: {
      de: 'Erledigtes wird sichtbar abgehakt und lässt sich nach einer einstellbaren Zeit ausblenden.',
      en: 'Finished items are visibly ticked off and can be hidden after a time you choose.',
    },
    text: {
      de: 'Tippst du an der Stationsanzeige auf „Fertig“, wird der Artikel sofort abgehakt; ist eine Bestellung komplett, färbt sich die Karte grün. In den Geräteeinstellungen legst du mit „Erledigte ausblenden“ fest, nach wie vielen Sekunden fertige Bestellungen verschwinden oder ob sie gesammelt am Ende stehen bleiben. Alle Karten sind gleich aufgebaut und zeigen Tisch, Abholung, To-go oder Theke.',
      en: 'When you tap "Ready" on the station display, the item is ticked off immediately; once an order is complete, its card turns green. In the device settings, "Clear completed" sets after how many seconds finished orders disappear, or whether they stay collected at the end. All cards share the same layout and show table, pickup, to-go or counter.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'neu',
    titel: {
      de: 'Mitglieder direkt anlegen',
      en: 'Create members directly',
    },
    kurz: {
      de: 'Beim Selbstbetrieb legst du Konten mit Startpasswort direkt in der Oberfläche an.',
      en: 'When self-hosting, you create accounts with a starting password right in the interface.',
    },
    text: {
      de: 'Wer OpenEOS selbst betreibt, hat oft keinen Mailserver für Einladungen. Unter „Mitglieder“ → „Mitglied hinzufügen“ gibt es deshalb den Reiter „Konto direkt anlegen“: Name, E-Mail und ein Startpasswort, das du dem neuen Mitglied weitergibst. Hat die Person schon ein Konto, fügst du sie ohne Passwort hinzu.',
      en: 'If you run OpenEOS yourself, you often have no mail server for invitations. Under "Members" → "Add member" there is now a "Create account directly" tab: name, email and a starting password that you pass on to the new member. If the person already has an account, you add them without a password.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'verbessert',
    titel: {
      de: 'Bestellung und Zahlung in einem Schritt',
      en: 'Order and payment in one step',
    },
    kurz: {
      de: 'Beim sofortigen Kassieren geht eine Bestellung erst nach der Zahlung an Küche und Stationen.',
      en: 'With immediate checkout, an order only reaches kitchen and stations once it is paid.',
    },
    text: {
      de: 'Kassierst du sofort, werden Bestellung und Zahlung jetzt gemeinsam gebucht. Bricht die Zahlung ab oder wird die Karte abgelehnt, entsteht keine Bestellung, und die Küche bekommt nichts, was nicht bezahlt ist. „Senden“ ohne Zahlung gibt es nur noch, wenn die Veranstaltung mit offenen Rechnungen arbeitet.',
      en: 'When you check out immediately, order and payment are now booked together. If the payment is cancelled or the card is declined, no order is created, and the kitchen gets nothing that has not been paid. "Send" without payment is only offered when the event works with open tabs.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'verbessert',
    titel: {
      de: 'Geräte übersichtlicher einrichten',
      en: 'Clearer device setup',
    },
    kurz: {
      de: 'Geräteeinstellungen neu gegliedert, „Verknüpft mit“ auf einen Blick, Kopplungscode am Stück.',
      en: 'Device settings reorganized, "Linked to" at a glance, pairing code in one piece.',
    },
    text: {
      de: 'Die Einstellungen eines Geräts sind jetzt nach Betrieb, Zahlung, Sicherheit, Anzeige und Aussehen gegliedert, und was von einer Wahl abhängt, steht direkt darunter: bei einer Kasse mit Tischen der Standardbereich und die Tischwahl, beim Kundendisplay die zugehörige Kasse, bei der Stationsanzeige der Standort. Die Kachel „Verknüpft mit“ zeigt sofort, wozu ein Gerät gehört. Der Kopplungscode erscheint als sechs Ziffern am Stück, und beim Eingeben darfst du ihn auch mit Leerzeichen einfügen.',
      en: 'A device\'s settings are now grouped into operation, payment, security, display and appearance, and whatever depends on a choice sits right below it: for a till with tables the default area and table selection, for a customer display its till, for a station display its station. The "Linked to" tile shows at once what a device belongs to. The pairing code appears as six digits in one piece, and you may paste it with spaces when entering it.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'verbessert',
    titel: {
      de: 'Ganz auf Englisch, auf Deutsch per Du',
      en: 'Fully in English, informal in German',
    },
    kurz: {
      de: 'Die englische Oberfläche ist vollständig, auf Deutsch sprechen wir dich mit Du an, Fehlermeldungen sind verständlich.',
      en: 'The English interface is complete, German now uses the informal "du", and error messages are easy to understand.',
    },
    text: {
      de: 'Stellst du Englisch ein, ist jetzt wirklich alles englisch, auch Navigation, Datumsangaben und Zahlen. Auf Deutsch spricht OpenEOS dich überall mit Du an, in der Oberfläche, in E-Mails und auf dem Bon. Fehlermeldungen sagen jetzt in deiner Sprache, was genau nicht geklappt hat, statt nur „Fehler“ zu melden.',
      en: 'If you choose English, everything really is in English now, including navigation, dates and numbers. In German, OpenEOS addresses you informally everywhere: in the interface, in emails and on the receipt. Error messages now tell you in your language what exactly went wrong instead of just saying "error".',
    },
  },
  {
    datum: '2026-10-08',
    art: 'verbessert',
    titel: {
      de: 'Frischeres Erscheinungsbild',
      en: 'A fresher look',
    },
    kurz: {
      de: 'Neue Schrift, neue Icons und Seitenköpfe, die überall gleich aufgebaut sind.',
      en: 'A new typeface, new icons and page headers that work the same everywhere.',
    },
    text: {
      de: 'Überschriften nutzen eine neue, kräftigere Schrift, und alle Icons stammen aus einem einheitlichen Satz. Jede Seite ist gleich aufgebaut: oben Titel und Beschreibung, die Aktionen wie „Schichtplan erstellen“ oder „Inventur erstellen“ an der Liste, zu der sie gehören. Detailseiten von Gerät, Schichtplan, Benutzer und Integration haben beschriftete Knöpfe statt reiner Symbole. Auf dem Telefon und im dunklen Modus wird alles sauber dargestellt.',
      en: 'Headlines use a new, bolder typeface, and all icons come from one consistent set. Every page follows the same pattern: title and description at the top, actions such as "Create shift plan" or "Create stocktake" on the list they belong to. Detail pages for devices, shift plans, users and integrations have labelled buttons instead of bare symbols. Everything displays cleanly on phones and in dark mode.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'verbessert',
    titel: {
      de: 'Support-Anfragen und Kontaktformulare bleiben vollständig in OpenEOS',
      en: 'Support requests and contact forms stay entirely within OpenEOS',
    },
    kurz: {
      de: 'Nachrichten an den Support werden nicht mehr an einen Messenger weitergeleitet.',
      en: 'Messages to support are no longer forwarded to a messenger.',
    },
    text: {
      de: 'Was du im Support-Chat oder über die Kontaktformulare der Website schreibst, wird jetzt ausschließlich in OpenEOS bearbeitet. Eine Weiterleitung an einen Messenger-Dienst gibt es nicht mehr; das Team wird per E-Mail benachrichtigt. Für dich ändert sich an der Bedienung nichts.',
      en: 'What you write in the support chat or through the contact forms on the website is now handled solely within OpenEOS. Messages are no longer forwarded to a messenger service; the team is notified by email. Nothing changes in how you use it.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'verbessert',
    titel: {
      de: 'Fehlerberichte enthalten weniger Daten',
      en: 'Error reports contain less data',
    },
    kurz: {
      de: 'Automatische Fehlerberichte beschränken sich auf das, was zur Fehlersuche nötig ist.',
      en: 'Automatic error reports are limited to what is needed to find the fault.',
    },
    text: {
      de: 'Tritt ein Fehler auf, schickt OpenEOS einen Bericht, damit wir ihn beheben können. Diese Berichte enthalten jetzt nur noch, was zur Fehlersuche nötig ist; persönliche Angaben und Bildschirmaufzeichnungen sind nicht mehr dabei.',
      en: 'When an error occurs, OpenEOS sends a report so we can fix it. These reports now contain only what is needed to find the fault; personal details and screen recordings are no longer included.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'behoben',
    titel: {
      de: 'Testbestellungen werden beim Freischalten gelöscht',
      en: 'Test orders are deleted on activation',
    },
    kurz: {
      de: 'Nach dem Freischalten tauchen Testbestellungen nicht mehr in Auswertungen und Beständen auf.',
      en: 'After activation, test orders no longer show up in reports and stock.',
    },
    text: {
      de: 'Die Kasse kündigt es an: Bestellungen aus dem Testmodus werden beim Freischalten gelöscht. Bisher blieben sie trotzdem stehen und zählten in Auswertungen, Beständen und Abholnummern mit. Jetzt verschwinden sie beim Freischalten wirklich, und die Veranstaltung startet sauber.',
      en: 'The till says so: orders from test mode are deleted on activation. Until now they stayed anyway and counted in reports, stock and pickup numbers. Now they really disappear on activation, and the event starts with a clean slate.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'behoben',
    titel: {
      de: 'Richtige Tage rund um Mitternacht',
      en: 'The right day around midnight',
    },
    kurz: {
      de: 'Eindeutige Bestellnummern, korrektes „Heute“ zwischen 0 und 2 Uhr und Schichten am richtigen Tag.',
      en: 'Unique order numbers, a correct "today" between midnight and 2 a.m. and shifts on the right day.',
    },
    text: {
      de: 'Kurz nach Mitternacht konnte dieselbe Bestellnummer zweimal vergeben werden, und Bestellungen zwischen 0 und 2 Uhr zählten in Übersicht und Auswertungen noch zum Vortag. Der Schicht-Generator legte Schichten einen Tag zu früh an. Alle drei richten sich jetzt nach dem Kalendertag deiner Organisation, und englische Datumsangaben erscheinen im gewohnten Format.',
      en: 'Shortly after midnight the same order number could be issued twice, and orders between midnight and 2 a.m. still counted towards the previous day in the dashboard and reports. The shift generator created shifts one day early. All three now follow the calendar day of your organization, and English dates appear in the usual format.',
    },
  },
  {
    datum: '2026-10-08',
    art: 'behoben',
    titel: {
      de: 'Kleinere Korrekturen',
      en: 'Smaller fixes',
    },
    kurz: {
      de: 'Artikelanzahl in der Übersicht, To-go an der Station, Mitgliederverwaltung und Darstellung.',
      en: 'Item counts on the dashboard, to-go at the station, member management and display.',
    },
    text: {
      de: 'Die letzten Aktivitäten in der Übersicht zeigten bei jeder Bestellung „0 Artikel“ – jetzt steht dort die richtige Zahl. To-go-Bestellungen erscheinen an der Stationsanzeige als To-go statt als Theke. Beim Entfernen und Ändern von Mitgliedern bleibt immer mindestens ein Admin in der Organisation, und jeder kann nur Rechte vergeben, die er selbst hat. Außerdem sind Menüs, Dialoge und Karten auf dem Telefon und im dunklen Modus nicht mehr abgeschnitten oder schlecht lesbar, und der Shop zeigt Pflichtfelder, Öffnungszeiten und den LIVE-Hinweis korrekt an.',
      en: 'Recent activity on the dashboard showed "0 items" for every order – it now shows the right number. To-go orders appear on the station display as to-go instead of counter. When members are removed or changed, an organization always keeps at least one admin, and everyone can only grant permissions they have themselves. Menus, dialogs and cards are no longer cut off or hard to read on phones and in dark mode, and the shop shows required fields, opening hours and the LIVE badge correctly.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'neu',
    titel: {
      de: 'OpenEOS kostenlos selbst betreiben',
      en: 'Run OpenEOS yourself, free of charge',
    },
    kurz: {
      de: 'Auf eigenem Server, für eine Organisation, ohne Gebühren — mit Anleitung im Handbuch.',
      en: 'On your own server, for one organisation, with no fees — with a guide in the handbook.',
    },
    text: {
      de: 'OpenEOS lässt sich jetzt kostenlos auf einem eigenen Server betreiben. Diese Variante ist bewusst schlank: eine Organisation, in der du alles verwaltest, ohne Abrechnung und ohne Selbstregistrierung — neue Mitglieder legst du selbst mit einem Startpasswort an. Wie man das mit Docker einrichtet, sichert und aktualisiert, steht im Handbuch unter „Selbst betreiben“. Am gehosteten Angebot unter openeos.de ändert sich nichts.',
      en: 'OpenEOS can now be run on your own server free of charge. This edition is deliberately lean: one organisation in which you manage everything, with no billing and no self-registration — you create new members yourself with a starting password. How to set it up with Docker, back it up and update it is described in the handbook under "Self-hosting". Nothing changes for the hosted service at openeos.de.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'neu',
    titel: {
      de: 'Küchenbildschirm einer Station zuordnen',
      en: 'Assign a kitchen screen to a station',
    },
    kurz: {
      de: 'In den Geräteeinstellungen wählst du, welche Station ein Bildschirm zeigt.',
      en: 'Device settings now let you choose which station a screen shows.',
    },
    text: {
      de: 'Ein Bildschirm im Stationsmodus meldete bisher „keine Station konfiguriert“, ohne dass sich das irgendwo ändern ließ. In den Einstellungen des Geräts stehen jetzt die Stationen der laufenden Veranstaltung zur Auswahl; danach zeigt der Bildschirm die Bestellungen dieser Station.',
      en: 'A screen in station mode used to report "no station configured" with no way to change that. The device settings now offer the stations of the running event; once one is chosen, the screen shows that station\'s orders.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'verbessert',
    titel: {
      de: 'Zwei-Faktor-Schutz abschalten nur mit Code',
      en: 'Turning off two-factor sign-in needs a code',
    },
    kurz: {
      de: 'Wer die Zwei-Faktor-Anmeldung abschaltet, bestätigt das mit einem aktuellen Code.',
      en: 'Turning off two-factor sign-in is now confirmed with a current code.',
    },
    text: {
      de: 'Um die Zwei-Faktor-Anmeldung abzuschalten oder neue Wiederherstellungscodes zu erzeugen, gibst du jetzt einen aktuellen Code aus deiner App, per E-Mail oder einen Wiederherstellungscode ein. So kann niemand den Schutz abschalten, nur weil an einem Gerät noch jemand angemeldet ist.',
      en: 'To turn off two-factor sign-in or create new recovery codes you now enter a current code from your app, by email, or a recovery code. That way nobody can remove the protection just because a device was left signed in.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Zahlungsanbieter-Zugangsdaten bleiben beim Speichern erhalten',
      en: 'Payment provider credentials survive saving settings',
    },
    kurz: {
      de: 'Funktioniert die Kartenzahlung nicht mehr? Bitte den SumUp- bzw. PayPal-Schlüssel neu eintragen.',
      en: 'Card payments stopped working? Please enter your SumUp or PayPal key again.',
    },
    text: {
      de: 'Beim Speichern der Organisationseinstellungen konnte ein hinterlegter SumUp- oder PayPal-Schlüssel unbrauchbar werden — die Kartenzahlung an der Kasse schlug danach fehl. Das ist behoben, und Zugangsdaten werden insgesamt zurückhaltender an die Oberfläche gegeben. Falls die Kartenzahlung bei dir seitdem nicht mehr funktioniert, trage den Schlüssel unter „Integrationen“ einmal neu ein.',
      en: 'Saving the organisation settings could leave a stored SumUp or PayPal key unusable, after which card payments at the till failed. This is fixed, and credentials are now handed to the interface far more sparingly. If card payments have not worked for you since, enter the key once more under "Integrations".',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Organisationseinstellungen speichern wieder vollständig',
      en: 'Organisation settings save completely again',
    },
    kurz: {
      de: 'Die Beschreibung der Organisation ging beim Speichern verloren — behoben.',
      en: 'The organisation description was lost on saving — fixed.',
    },
    text: {
      de: 'Die Beschreibung der Organisation wurde beim Speichern nicht übernommen. Außerdem fehlte Betreibern mit eigener Organisation der Reiter „Organisation“ in den Einstellungen. Beides ist behoben.',
      en: 'The organisation description was not kept when saving, and operators with their own organisation did not see the "Organisation" tab in the settings. Both are fixed.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Sprachwechsel bleibt auf der Seite',
      en: 'Switching language keeps your page',
    },
    kurz: {
      de: 'Nach dem Umstellen der Sprache landet man nicht mehr auf der Startseite.',
      en: 'Changing the language no longer sends you back to the start page.',
    },
    text: {
      de: 'Wer in den Einstellungen die Sprache umstellte, landete bisher auf der Startseite. Jetzt bleibt die Seite offen, auf der du gerade bist.',
      en: 'Changing the language in the settings used to send you back to the start page. The page you are on now stays open.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Bon mit Mehrwertsteuer und Rückgeld',
      en: 'Receipts show VAT and change',
    },
    kurz: {
      de: 'Der Bon weist die enthaltene MwSt je Steuersatz aus und druckt das Rückgeld.',
      en: 'Receipts now show the VAT contained per rate and print the change.',
    },
    text: {
      de: 'Kassenbons zeigten bisher weder die enthaltene Mehrwertsteuer noch das Rückgeld. Jetzt steht für jeden Steuersatz eine eigene Zeile auf dem Bon, Pfand und Trinkgeld bleiben dabei außen vor. Bei Barzahlung druckt der Bon das Rückgeld, sobald an der Kasse der erhaltene Betrag eingegeben wird. Organisationen, die als Kleinunternehmer oder steuerbefreit eingetragen sind, bekommen weiterhin keine MwSt-Zeile.',
      en: 'Receipts used to show neither the VAT they contain nor the change. Each VAT rate now gets its own line, leaving deposits and tips out. For cash payments the receipt prints the change as soon as the received amount is entered at the till. Organisations registered as VAT-exempt still get no VAT line.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Shop-Öffnungszeiten nach Ortszeit',
      en: 'Shop opening hours follow local time',
    },
    kurz: {
      de: 'Wöchentliche Öffnungszeiten im Shop gelten jetzt in der Zeitzone der Veranstaltung.',
      en: "Weekly shop hours now apply in the event's time zone.",
    },
    text: {
      de: 'Wöchentliche Öffnungszeiten des Online-Shops wurden bisher nicht in der Zeitzone der Veranstaltung berechnet. Dadurch konnte der Shop eine oder zwei Stunden zu früh oder zu spät öffnen, besonders rund um die Zeitumstellung. Jetzt gelten die Zeiten genau so, wie sie eingetragen sind.',
      en: "Weekly opening hours of the online shop were not calculated in the event's time zone, so the shop could open an hour or two early or late, especially around the clock change. The hours now apply exactly as entered.",
    },
  },
  {
    datum: '2026-10-03',
    art: 'verbessert',
    titel: {
      de: 'Nachricht bei der Schichtbestätigung',
      en: 'A message with a shift confirmation',
    },
    kurz: {
      de: 'Was du beim Bestätigen einer Schicht schreibst, steht jetzt in der E-Mail an den Helfer.',
      en: 'What you write when confirming a shift now appears in the email to the helper.',
    },
    text: {
      de: 'Beim Bestätigen einer Schichtanmeldung ließ sich eine Nachricht eingeben, sie kam aber nie an. Jetzt steht sie in der Bestätigungsmail an den Helfer, zusammen mit deinem Namen.',
      en: 'When confirming a shift registration you could enter a message, but it never arrived. It now appears in the confirmation email to the helper, together with your name.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'verbessert',
    titel: {
      de: 'Angemeldete Geräte erkennbar',
      en: 'Recognisable signed-in devices',
    },
    kurz: {
      de: 'Die Sitzungsliste zeigt Browser und System, markiert dieses Gerät und wächst nicht mehr endlos.',
      en: 'The session list shows browser and system, marks this device and no longer grows endlessly.',
    },
    text: {
      de: 'Unter Einstellungen → Sicherheit stand bisher bei jeder Anmeldung „Unbekanntes Gerät“, und die Liste wurde ständig länger. Jetzt siehst du Browser und Betriebssystem, das Gerät, an dem du gerade sitzt, ist markiert, und jede Anmeldung erscheint nur einmal. „Alle anderen abmelden“ lässt die eigene Sitzung bestehen.',
      en: 'Settings → Security used to list every sign-in as "Unknown device", and the list kept growing. You now see browser and operating system, the device you are using is marked, and each sign-in appears only once. "Sign out all others" keeps your own session.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Modulrechte gelten auch per Direktlink',
      en: 'Module permissions apply to direct links too',
    },
    kurz: {
      de: 'Mitglieder ohne das passende Recht kommen auch über einen Link nicht mehr auf die Seite.',
      en: 'Members without the matching permission can no longer reach the page via a link either.',
    },
    text: {
      de: 'Ein Mitglied ohne Recht für Veranstaltungen, Produkte, Geräte und so weiter sah den Menüpunkt zwar nicht, konnte die Seite aber über einen direkten Link öffnen. Jetzt geht es dann zurück zur Übersicht.',
      en: 'A member without permission for events, products, devices and so on did not see the menu item, but could still open the page through a direct link. They are now taken back to the dashboard.',
    },
  },
  {
    datum: '2026-10-03',
    art: 'behoben',
    titel: {
      de: 'Kleinigkeiten in Anmeldung und Einstellungen',
      en: 'Small fixes in sign-in and settings',
    },
    kurz: {
      de: 'Fehlermeldungen in deiner Sprache, und „Speichern“ wird nach dem Speichern wieder grau.',
      en: 'Error messages in your language, and "Save" greys out again after saving.',
    },
    text: {
      de: 'Falsche Anmeldedaten und Fehler beim Zurücksetzen des Passworts werden jetzt in der eingestellten Sprache gemeldet statt auf Englisch bzw. Deutsch. In Profil und Organisationseinstellungen wird der Speichern-Knopf nach dem Speichern wieder inaktiv, damit sichtbar ist, dass nichts mehr offen ist. Dialoge sind für Bildschirmleser besser zugänglich.',
      en: 'Wrong sign-in details and password reset errors are now reported in your chosen language instead of always in English or German. In the profile and organisation settings the save button becomes inactive again after saving, so you can see nothing is pending. Dialogs work better with screen readers.',
    },
  },
  {
    datum: '2026-09-24',
    art: 'behoben',
    titel: {
      de: 'Kassen und Bildschirme verbinden sich wieder',
      en: 'Tills and screens connect again',
    },
    kurz: {
      de: 'Geräte wurden dauerhaft als „offline“ angezeigt — das ist behoben.',
      en: 'Devices were permanently shown as offline — fixed.',
    },
    text: {
      de: 'Kassen und Anzeigen konnten ihre Live-Verbindung nicht aufbauen und wurden dauerhaft als „offline“ angezeigt, während die Bedienung selbst weiterlief. Bestellungen erreichten Küche und Anzeigen dadurch nicht sofort. Die Verbindung steht wieder; die Geräte müssen die Seite einmal neu laden.',
      en: 'Tills and screens could not open their live connection and were permanently shown as offline, even though they otherwise worked. Orders therefore did not reach the kitchen and the screens straight away. The connection works again; devices need to reload the page once.',
    },
  },
  {
    datum: '2026-09-24',
    art: 'neu',
    titel: {
      de: 'Der Preis steht beim Anlegen dabei',
      en: 'The price is shown as you create an event',
    },
    kurz: {
      de: 'Was das Freischalten kostet, steht jetzt direkt unter dem Zeitraum.',
      en: 'What activation costs now appears right under the date range.',
    },
    text: {
      de: 'Beim Anlegen einer Veranstaltung steht jetzt direkt unter dem Zeitraum, was das Freischalten kosten wird — mit Rechenweg und dem Hinweis, dass Testen kostenlos ist. Bisher tauchte der Betrag erst im Bezahldialog auf, also ganz am Ende der Einrichtung.',
      en: 'When you create an event, the cost of activating it now appears directly under the date range, with the arithmetic and a note that testing is free. Previously the amount only turned up in the checkout dialog, at the very end of setting up.',
    },
  },
  {
    datum: '2026-09-24',
    art: 'behoben',
    titel: {
      de: 'Veranstaltungen lassen sich löschen',
      en: 'Events can be deleted',
    },
    kurz: {
      de: 'Das Löschen schlug bisher immer fehl.',
      en: 'Deleting an event always failed before.',
    },
    text: {
      de: 'Das Löschen einer Veranstaltung endete bisher mit einer Fehlermeldung. Jetzt funktioniert es. Die Veranstaltung verschwindet aus der Liste; Bestellungen und Abrechnungsstände bleiben im Hintergrund erhalten, damit die Buchhaltung vollständig bleibt.',
      en: 'Deleting an event used to end in an error message. It works now. The event disappears from the list while orders and billing records are kept in the background, so the accounts stay complete.',
    },
  },
  {
    datum: '2026-09-24',
    art: 'neu',
    titel: {
      de: 'Antwort vom Support kommt per E-Mail',
      en: 'Support replies arrive by email',
    },
    kurz: {
      de: 'Eine Antwort im Support-Chat meldet sich jetzt per E-Mail.',
      en: 'A reply in the support chat now notifies you by email.',
    },
    text: {
      de: 'Wenn wir auf eine Support-Anfrage antworten, bekommst du eine E-Mail mit einem Auszug und einem Link in den Chat. Bisher musste man von sich aus nachsehen, ob schon etwas da war.',
      en: 'When we reply to a support request you now receive an email with an excerpt and a link into the chat. Previously you had to go and look for yourself.',
    },
  },
  {
    datum: '2026-09-24',
    art: 'verbessert',
    titel: {
      de: 'Abmelden beendet die Sitzung sofort',
      en: 'Signing out ends the session immediately',
    },
    kurz: {
      de: 'Der Zugang gilt ab dem Abmelden nicht mehr — auf diesem Gerät allein.',
      en: 'Access ends the moment you sign out — on that device only.',
    },
    text: {
      de: 'Nach dem Abmelden war der Zugang technisch noch bis zu einer Stunde gültig. Jetzt endet er sofort. Betroffen ist nur das Gerät, an dem du dich abmeldest — an der Kasse abzumelden wirft niemanden im Büro hinaus.',
      en: 'After signing out, access technically remained valid for up to an hour. It now ends at once, and only for the device you sign out from — signing out at the till does not throw anyone out of the office.',
    },
  },
  {
    datum: '2026-09-24',
    art: 'verbessert',
    titel: {
      de: 'Handbuch von der Registrierung bis zur Kasse',
      en: 'A handbook from signing up to selling',
    },
    kurz: {
      de: 'docs.openeos.de führt jetzt Schritt für Schritt durch die Einrichtung.',
      en: 'docs.openeos.de now walks you through setup step by step.',
    },
    text: {
      de: 'Das Handbuch unter docs.openeos.de ist neu aufgebaut: ein Weg von der Registrierung über die Einrichtung bis zum Verkauf am Festtag, mit neuen Kapiteln zur Kasse und zu den Anzeigen und mit aktuellen Bildern.',
      en: 'The handbook at docs.openeos.de has been rebuilt as a path: from signing up through setup to selling on the day, with new chapters on the till and the screens, and with current screenshots.',
    },
  },
  {
    datum: '2026-09-17',
    art: 'neu',
    titel: {
      de: 'Bildschirme per Code verbinden',
      en: 'Connect screens with a code',
    },
    kurz: {
      de: 'Fernseher und Tablets zeigen eine Zahl — die gibst du in OpenEOS ein, fertig.',
      en: 'TVs and tablets show a number — enter it in OpenEOS and you are done.',
    },
    text: {
      de: 'Ein Fernseher oder Tablet zeigt beim Start eine sechsstellige Zahl. Diese Zahl gibst du in OpenEOS ein — fertig. Wer ein Handy dabei hat, scannt stattdessen den QR-Code auf dem Bildschirm. Ein Kabel oder eine Einrichtung am Gerät selbst ist nicht nötig.',
      en: 'A TV or tablet shows a six-digit number when it starts. Enter that number in OpenEOS and you are done. With a phone to hand, scan the QR code on the screen instead. Nothing needs to be set up on the device itself.',
    },
  },
  {
    datum: '2026-09-17',
    art: 'neu',
    titel: {
      de: 'Bildschirme selbst gestalten',
      en: 'Style your screens',
    },
    kurz: {
      de: 'Hell oder dunkel, große Schrift, eigene Überschrift — je Bildschirm einstellbar.',
      en: 'Light or dark, large text, your own heading — set per screen.',
    },
    text: {
      de: 'Für jeden Bildschirm lässt sich einstellen, wie er aussieht: hell oder dunkel, normale oder große Schrift für weit entfernte Monitore, eine eigene Überschrift und ein eigener Begrüßungstext. Änderungen erscheinen sofort auf dem Bildschirm — du musst nicht hingehen.',
      en: 'Every screen can be set up individually: light or dark, normal or large text for monitors further away, its own header and its own welcome message. Changes appear on the screen straight away — no need to walk over to it.',
    },
  },
  {
    datum: '2026-09-17',
    art: 'verbessert',
    titel: {
      de: 'Küchenanzeige zeigt Bestellungen sofort',
      en: 'Kitchen screen shows orders immediately',
    },
    kurz: {
      de: 'Neue Bestellungen erscheinen ohne Verzögerung und lassen sich antippen.',
      en: 'New orders appear without delay and can be tapped to clear.',
    },
    text: {
      de: 'Bisher hat die Küchenanzeige alle 30 Sekunden nachgesehen, ob etwas Neues da ist. Im schlechtesten Fall lag eine Bestellung also eine halbe Minute herum, bevor sie jemand sah. Jetzt erscheint sie, sobald sie aufgenommen wurde.',
      en: 'The kitchen screen used to check for new orders every 30 seconds, so an order could sit there for half a minute before anyone saw it. Now it appears the moment it is taken.',
    },
  },
  {
    datum: '2026-09-16',
    art: 'neu',
    titel: {
      de: 'Anmelden ohne Passwort',
      en: 'Sign in without a password',
    },
    kurz: {
      de: 'Link per E-Mail anfordern statt Passwort eintippen.',
      en: 'Request a link by email instead of typing a password.',
    },
    text: {
      de: 'Du kannst dir einen Anmeldelink per E-Mail schicken lassen, statt ein Passwort einzugeben. Der Link gilt 15 Minuten und funktioniert genau einmal. Ein Passwort kannst du weiterhin verwenden — und wer sich neu anmeldet, braucht gar keines mehr zu vergeben.',
      en: 'You can have a sign-in link emailed to you instead of typing a password. The link is valid for 15 minutes and works exactly once. Passwords still work — and new accounts no longer need one at all.',
    },
  },
  {
    datum: '2026-09-16',
    art: 'behoben',
    titel: {
      de: 'Zwei-Faktor-Anmeldung greift wieder',
      en: 'Two-factor sign-in works again',
    },
    kurz: {
      de: 'Der zweite Faktor wird jetzt tatsächlich geprüft.',
      en: 'The second factor is now actually enforced.',
    },
    text: {
      de: 'Wer die Anmeldung mit zusätzlichem Code eingerichtet hatte, wurde beim Anmelden nicht danach gefragt — das Passwort allein genügte. Das ist behoben: Der Code wird jetzt verlangt, bevor die Anmeldung abgeschlossen ist. Wenn du ein Gerät als vertrauenswürdig markiert hast, bleibt es dabei.',
      en: 'Anyone who had set up sign-in with an extra code was never asked for it — the password alone was enough. Fixed: the code is now required before sign-in completes. Devices you marked as trusted stay trusted.',
    },
  },
  {
    datum: '2026-09-09',
    art: 'neu',
    titel: {
      de: 'Erste Schritte und Rundgang',
      en: 'Getting started and a guided tour',
    },
    kurz: {
      de: 'Ein geführter Rundgang zeigt die wichtigsten Stellen.',
      en: 'A guided tour points out the important places.',
    },
    text: {
      de: 'Neue Konten bekommen auf der Startseite eine Liste mit den Schritten bis zur ersten Bestellung. Beim ersten Anmelden führt ein kurzer Rundgang durch die Oberfläche. Beides lässt sich jederzeit ausblenden.',
      en: 'New accounts get a checklist on the dashboard covering everything up to the first order. On first sign-in, a short tour walks through the interface. Both can be dismissed at any time.',
    },
  },
  {
    datum: '2026-09-09',
    art: 'neu',
    titel: {
      de: 'Veranstaltung erst testen, dann bezahlen',
      en: 'Try an event before paying for it',
    },
    kurz: {
      de: 'Bis zu 25 Bestellungen kostenlos ausprobieren.',
      en: 'Try up to 25 orders at no cost.',
    },
    text: {
      de: 'Eine Veranstaltung lässt sich im Testmodus mit bis zu 25 Bestellungen ausprobieren, ohne etwas zu bezahlen. Erst wenn du darüber hinaus verkaufen willst, wird sie freigeschaltet.',
      en: 'An event can be tried in test mode with up to 25 orders at no cost. Only when you want to sell beyond that does it need activating.',
    },
  },
  {
    datum: '2026-09-02',
    art: 'neu',
    titel: {
      de: 'Bezahlen per Karte statt auf Rechnung',
      en: 'Card payment instead of an invoice',
    },
    kurz: {
      de: 'Freischalten per Karte oder Lastschrift, Rechnung kommt automatisch.',
      en: 'Activate by card or direct debit; the invoice follows automatically.',
    },
    text: {
      de: 'Veranstaltungen werden jetzt direkt per Karte oder Lastschrift bezahlt. Die Rechnung kommt automatisch per E-Mail und liegt zusätzlich unter „Rechnungen“ zum Herunterladen bereit.',
      en: 'Events are now paid by card or direct debit. The invoice arrives by email automatically and is also available for download under "Invoices".',
    },
  },
];

/**
 * Welche Version an welchem Tag erschienen ist — nur die nummerierten
 * Releases 1.0 bis 2.0. EINGEFROREN: hier kommt keine Zeile mehr dazu.
 *
 * Getrennt von den Eintraegen gehalten: drei Neuerungen desselben Tages
 * gehoeren zur selben Veroeffentlichung, und dreimal dieselbe Nummer
 * abzutippen heisst, dass sie irgendwann auseinanderlaufen.
 *
 * Seit 2.0 gibt es keine Release-Nummern mehr, sondern eine fortlaufende
 * Veroeffentlichung: Jede Uebernahme nach main bekommt ein Datum als
 * Kennung (Git-Tag vJJJJ.MM.TT, Image-Tag :JJJJ.MM.TT). Eintraege nach
 * LETZTES_LEGACY_RELEASE bekommen ihre Kennung deshalb automatisch aus
 * dem eigenen Datum (siehe versionFuer) — niemand muss mehr etwas
 * eintragen.
 */
export const LEGACY_RELEASES: Readonly<Record<string, string>> = {
  '2026-12-18': '2.0',
  '2026-11-19': '1.8',
  '2026-10-29': '1.7',
  '2026-10-08': '1.6',
  '2026-10-03': '1.5',
  '2026-09-24': '1.4',
  '2026-09-17': '1.3',
  '2026-09-16': '1.2',
  '2026-09-09': '1.1',
  '2026-09-02': '1.0',
};

/** Datum des letzten nummerierten Releases (2.0). Danach zaehlt das Datum. */
export const LETZTES_LEGACY_RELEASE = '2026-12-18';

/**
 * Die Version eines Changelog-Datums.
 *
 * - bis einschliesslich 2.0: die alte Nummer aus LEGACY_RELEASES
 *   ('2026-12-18' -> '2.0', versionType 'legacy')
 * - danach: das Datum selbst als Kennung ('2026-12-19' -> '2026.12.19',
 *   versionType 'date') — dieselbe Schreibweise wie Git- und Image-Tags
 *
 * Ein altes Datum ohne Nummer gibt es nicht (der Test prueft das); falls
 * doch, bleibt die Version leer statt eine falsche zu erfinden.
 */
export function versionFuer(datum: string): {
  version: string | null;
  versionType: ChangelogVersionsArt | null;
} {
  const legacy = LEGACY_RELEASES[datum];
  if (legacy) return { version: legacy, versionType: 'legacy' };
  if (datum > LETZTES_LEGACY_RELEASE && /^\d{4}-\d{2}-\d{2}$/.test(datum)) {
    return { version: datum.replaceAll('-', '.'), versionType: 'date' };
  }
  return { version: null, versionType: null };
}
