# Radio PL

Lekka, jednoekranowa aplikacja z polskimi stacjami radiowymi na telewizory Samsung (Tizen). Bez bibliotek, kont i własnej analityki.

![Radio PL](docs/screen.png)

## Funkcje

- 24 stacje na jednym ekranie, ostatnia włącza się sama
- strumień od pierwszych danych: `fetch` → WebCodecs → Web Audio (MP3, AAC, HLS z segmentami AAC)
- automatyczne przejście na adres zapasowy po awarii strumienia
- czarne tło i przygaszone elementy pod OLED
- nie blokuje systemowego wygaszacza

## Sterowanie

| Pilot | Działanie |
|---|---|
| Strzałki | wybór stacji |
| OK | graj / zatrzymaj |
| CH + / − | następna / poprzednia |
| 0–9 | numer stacji |
| Play / Pauza | pauza i wznowienie |
| Wstecz | wyjście |

## Instalacja

Aplikacji nie ma w sklepie Samsung. Plik z [wydań](https://github.com/Korvix/RadioPL/releases) jest **niepodpisany**: telewizor przyjmie go dopiero po podpisaniu własnym certyfikatem Samsung z DUID Twojego TV.

1. Włącz Developer Mode w TV i wpisz IP komputera.
2. W VS Code zainstaluj rozszerzenie *Tizen* i utwórz certyfikat **Samsung** (nie Tizen) z DUID telewizora.
3. Zbuduj, podpisz i zainstaluj:

```powershell
./build.ps1 -SignProfile nazwa_profilu
tz install -e IP_TELEWIZORA:26101 -p dist/RadioPL.wgt
```

Sprawdzone na emulatorze Tizen 10.0. Na telewizorze wersja 1.0.0 nie była jeszcze testowana.

## Rozwój

- stacje: `app/stations.js`
- testy: `node test.js`
- wydanie: zmień `version` w `app/config.xml` i wypchnij tag `vX.Y.Z`
- loga: adresy w `app/stations.js`, wczytywane w locie; gdy się nie uda, kafelek pokazuje nazwę

## Zastrzeżenia

Projekt niezależny, niezwiązany z Samsungiem ani z nadawcami. Aplikacja łączy się wprost z ich serwerami i niczego nie retransmituje. Nazwy i znaki stacji należą do właścicieli; loga nie są częścią repozytorium, aplikacja wczytuje je przy starcie z serwerów stacji i katalogów (te serwery widzą Twój adres IP). Część adresów pochodzi z katalogu [Radio Browser](https://www.radio-browser.info/).

Kod na licencji [MIT](LICENSE).
