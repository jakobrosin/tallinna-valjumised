# Muudatuste logi

Siin on kirjas kõik märkimisväärsed muudatused rakenduses Tallinna väljumised. Uusim uuendus on esimene.

Logi järgib tava [Keep a Changelog](https://keepachangelog.com/en/2.0.0/). Rakendust avaldatakse jooksvalt, seepärast tähistab iga uuendust kuupäev, mitte versiooninumber.

## 14. detsember 2026

### Lisatud

- Avalehel on uus nupp „Olulised kohad“. Sealt saab avada näiteks bussijaama, Balti jaama või lennujaama lehe. Lehel on kõik selle koha lähedal olevad peatused, iga peatus omaette pealkirjana, ja nende väljumised reaalajas. ([PR 7](https://github.com/jakobrosin/tallinna-valjumised/pull/7))

### Muudetud

- Avalehe pealkiri on nüüd „Lähimad peatused“. Peatuste loendi kohal eraldi pealkirja enam ei ole. ([PR 4](https://github.com/jakobrosin/tallinna-valjumised/pull/4))
- Rakendusel on uus välimus. Leht on kergelt sinaka tooniga ning peatused ja väljumised on valgetel paneelidel, tumedas režiimis veidi heledamatel. Väljumise reas on liini number sinises kastis ja järgmine aeg suurelt rea paremas servas. Kui andmed on aegunud, on suure aja asemel eraldi rida, mis algab sõnaga „Aegunud“. Rakendusel on uus ikoon, peatusetahvel sõiduplaaniga, ja sama märk on avalehe pealkirja kohal. Ekraanilugeja loeb kõike nagu enne. ([PR 4](https://github.com/jakobrosin/tallinna-valjumised/pull/4))
- Trammiliinidel on nüüd samad nimed nagu linnas: T1 kuni T6, näiteks „tramm T4“. Enne näitas rakendus neid ilma T-täheta. ([PR 5](https://github.com/jakobrosin/tallinna-valjumised/pull/5))
- Kui asukohta ei õnnestu määrata või sinu lähedal peatusi ei ole, soovitab rakendus nüüd ka olulist kohta. ([PR 7](https://github.com/jakobrosin/tallinna-valjumised/pull/7))
- Lähimate peatuste loendis on nüüd kõik peatused, mis on sinust kuni 300 meetri kaugusel. Kui neid on vähem kui kaheksa, näitab rakendus endiselt kaheksat lähimat. ([PR 7](https://github.com/jakobrosin/tallinna-valjumised/pull/7))

### Parandatud

- Ülemiste jaama kahel trammipeatusel puudusid liinid ja suunad. Nüüd on need näha. ([PR 5](https://github.com/jakobrosin/tallinna-valjumised/pull/5))

## 12. detsember 2026

Esimene avalik uuendus. Rakendus kolis uuele aadressile, sai kasutusjuhendi ja näitab nüüd õigesti ka nende peatuste väljumisi, mis varem tühjad paistsid.

### Lisatud

- Kasutusjuhend. Selle leiad avalehe ja peatuse lehe lõpust lingiga „Kasutusjuhend“. Sama tekst on ka projekti README-failis.
- Peatuse avamisel ütleb rakendus kohe järgmise väljumise, näiteks „Buss 21 suunas Landi, väljub 3 minuti pärast.“ Nupp „Uuenda“ ütleb selle uuesti.
- Peale asukoha lubamist nimetab rakendus sulle kõige lähema peatuse, näiteks „Lähim peatus Hobujaama, 60 meetrit.“
- Peatuste loendis on iga peatuse juures suunad ja liinid sõiduki liigi kaupa, näiteks „trammid 1, 2, 3, bussid 5, 67“. Nii saad sama nimega peatustel vahet teha.
- Otsing ütleb, mitu peatust ta leidis.
- Iga lehe lõpus on kuupäev, millal rakendust viimati uuendati.
- Muudatuste logi. Selle leiad kasutusjuhendi lehelt, kasutusjuhendi järelt. ([PR 2](https://github.com/jakobrosin/tallinna-valjumised/pull/2))

### Muudetud

- Rakendus asub nüüd aadressil [jakobrosin.github.io/tallinna-valjumised](https://jakobrosin.github.io/tallinna-valjumised/). Kui lisasid rakenduse varem telefoni avakuvale, lisa see uuelt aadressilt uuesti. ([PR 1](https://github.com/jakobrosin/tallinna-valjumised/pull/1))
- Avalehe esimene asi on nüüd pealkiri „Lähedal asuvad peatused“. Ekraanilugejaga jõuad nuppudeni kiiremini.
- Otsing avaneb nupuga „Otsi peatust“. Sulgeda saad sama nupuga või klahviga Esc.
- Asukohanupu nimi on nüüd „Näita minule lähimaid peatuseid“.
- Otsing leiab peatuse ka siis, kui kirjutad nime täpitähtedeta, sidekriipsuta või punktiga lõpus.
- Kui rakendus ei ole mõnda aega värsket teavet saanud, näitab ta sõna „Aegunud“ ja viimati teada olnud kellaaega. Minuteid ta siis edasi ei loe.
- Rakendus küsib Tallinna andmeteenusest aegu harvemini, kui järgmise väljumiseni on palju aega. Kui sa lehte pikka aega ei kasuta, lõpetab ta küsimise. Jätkamiseks vali nupp „Uuenda“.
- Kaugused on lühemalt kirjas, näiteks „240 meetrit“. Kui telefon teab asukohta ainult ligikaudu, on kauguse ees sõna „umbes“.
- Rakenduse lähtekood on nüüd avalik ja MIT-litsentsi all.

### Eemaldatud

- Link „Liigu põhisisu juurde“ ja lehe päis rakenduse nimega. Rakenduse nimi on nüüd lehe lõpus.
- Selgitav lõik asukoha kasutamise kohta avalehel. Rakendus kasutab asukohta endiselt ainult sinu seadmes.

### Parandatud

- Umbes 200 peatust näitasid alati teadet „Lähiajal väljumisi ei ole“, kuigi sõidukid olid tulemas. Nende hulgas olid Lennujaam, Vanasadam ja Bussijaam. Nüüd on väljumised näha.
- Peatus, kust parajasti midagi ei välju, näitas veateadet. Nüüd ütleb rakendus „Lähiajal väljumisi ei ole“.
- Kui avasid telefoni lukust, teatas ekraanilugeja ekslikult, et andmed pole saadaval, ja kohe seejärel, et need on taas saadaval. Nüüd on lukust avamine vaikne.
- Trammiliinid olid peatuste loendis ühe nimega ja peatuse lehel teisega, näiteks „4“ ja „T4“. Nüüd on mõlemal lehel „4“.
- Asukohanupp jäi kinni, kui telefon asukohta ei andnud. Nüüd ütleb rakendus 30 sekundi pärast, et asukoha määramine võttis liiga kaua aega.
- Link „Tagasi“ ei töötanud vahel esimesel korral. Nüüd töötab.
- Kellaajad võisid kellakeeramise ööl olla tunni võrra valed. Nüüd on need õiged.
- Otsinguvälja äär oli nii hele, et välja oli raske näha. Nüüd on äär tumedam.
- Klaviatuuriga liikudes oli aktiivse nupu või välja ümber punane raam, mis nägi välja nagu veateade. Nüüd on raam kahevärviline: väljaspool sinine ja seespool lehe tausta värvi. Nii paistab raam välja igal taustal, ka sinise nupu ümber ja teksti kõrval. ([PR 2](https://github.com/jakobrosin/tallinna-valjumised/pull/2), [PR 3](https://github.com/jakobrosin/tallinna-valjumised/pull/3))
- Suure tekstiga kitsal ekraanil nihkus leht külgsuunas. Nüüd murduvad pikad sõnad järgmisele reale.
- Vanemas iPhone’is, mille iOS on vanem kui 17.4, väljumised ei laadinud. Nüüd laadivad.

## 28. oktoober 2026

Esimene proovikõlblik versioon.

### Lisatud

- Lähimate peatuste leidmine sinu asukoha järgi.
- Peatuse otsimine nime järgi.
- Peatuse leht, kus on iga liini ja suuna järgmine väljumine ja sellele järgnev väljumine.
- Rakenduse saab lisada telefoni avakuvale ja see avaneb ka ilma internetiühenduseta.
