# Album dataset schema

Raw files live in `data/raw/*.json`. Each file is a JSON **array** of album objects.

```json
{
  "id": "daft-punk--discovery",
  "title": "Discovery",
  "artist": "Daft Punk",
  "year": 2001,
  "genres": ["Electronic"],
  "popularity": 10,
  "aliases": []
}
```

| field | type | rules |
|-------|------|-------|
| `id` | string | `slug(artist) + "--" + slug(title)`. slug = lowercase, ASCII only (strip diacritics), non-alphanumerics -> `-`, collapse repeats, trim `-`. Must be unique. |
| `title` | string | Canonical studio-album title, as printed on the cover / on Spotify. No "(Deluxe)", "(Remastered)", etc. Keep stylization that is part of the name: `To Pimp a Butterfly`, `SOUR`, `DAMN.`, `÷`, `folklore`. |
| `artist` | string | Primary artist as credited. Collaborations use ` & ` or the credited name (`Silk Sonic`, `Jay-Z & Kanye West`). |
| `year` | integer | Original release year. |
| `genres` | string[] | 1–3 values from the taxonomy below, most relevant first. |
| `popularity` | integer | 4–10 using the rubric below. Do not include anything below 4. |
| `aliases` | string[] | Optional. Other names people would type: `"The White Album"` for `The Beatles`, `"Untitled"`/`"Zoso"` for `Led Zeppelin IV`, `"Ye"` for `ye`, `"Divide"` for `÷`, `"Blond"` for `Blonde`. Omit or `[]` if none. |

Only **albums** (and famous EPs/mixtapes that people treat as albums). No singles, no compilations
unless the compilation itself is iconic (`Legend` by Bob Marley, `1` by The Beatles).

## Genre taxonomy (use these exact strings)

```
Pop, Hip-Hop, R&B, Soul, Rock, Indie, Alternative, Metal, Punk, Electronic,
Country, Folk, Jazz, K-Pop, Latin, Reggae, Soundtrack
```

Guidance:
- Trap / drill / boom-bap -> `Hip-Hop`. Neo-soul -> `R&B` + `Soul`. Funk -> `Soul` (+ `Pop` if crossover).
- Classic rock, grunge, prog, hard rock -> `Rock` (+ `Alternative` for grunge/90s alt).
- Indie rock / indie pop / dream pop -> `Indie` (+ `Rock` or `Pop`). Britpop -> `Rock` + `Alternative`.
- Pop punk / emo -> `Punk` + `Alternative` (or `Rock`). Hardcore -> `Punk`.
- EDM / house / techno / synth / french house / hyperpop -> `Electronic` (+ `Pop` if crossover).
- Reggaeton / Latin pop / Latin trap -> `Latin` (+ `Pop` or `Hip-Hop`).
- Musicals, film scores, Disney -> `Soundtrack`.
- Singer-songwriter -> `Folk` and/or `Pop`.

## Popularity rubric (1–10)

Target audience: people who are **20–30 years old in 2026** (born ~1996–2006). Their formative
music years are roughly 2008–2024, but they also know the "canon" everyone knows.
Score = how likely a random person in that group recognizes the album (cover + name).

| score | meaning | examples |
|-------|---------|----------|
| 10 | Ubiquitous. Nearly everyone knows the cover on sight. | Thriller, Abbey Road, Nevermind, The Dark Side of the Moon, 21, 1989, To Pimp a Butterfly, Blonde, Currents, AM, good kid m.A.A.d city, My Beautiful Dark Twisted Fantasy, Discovery, Rumours, Back to Black, SOUR, After Hours, Lemonade, Scorpion, Astroworld |
| 9 | Very famous. Almost every music fan knows it; most casual listeners do too. | Channel Orange, Born to Die, Melodrama, Igor, Flower Boy, Is This It, Ok Computer, Purple Rain, Sgt. Pepper's, Illmatic, The Chronic, Red (Taylor's Version), Un Verano Sin Ti, Happier Than Ever, Damn., Graduation |
| 8 | Famous. Most fans of any genre know it. | Whatever People Say I Am, Take Care, Nothing Was the Same, Ctrl, In Rainbows, Blonde on Blonde, Because the Internet, Norman F***ing Rockwell!, Random Access Memories, Beerbongs & Bentleys, Doo-Wops & Hooligans |
| 7 | Well known within its genre; many casual fans recognize it. | Teens of Denial, Punisher, Man on the Moon II, Stankonia, Tha Carter III, Hot Fuss, Funeral, Merriweather Post Pavilion, Songs in the Key of Life |
| 6 | Known to genre fans. | Room 25, Sunbather, Titanic Rising, Amerikkka's Most Wanted, Hounds of Love |
| 5 | Known to committed fans of the artist/genre. | |
| 4 | Notable but niche. Include only if it is a critical landmark. | |

Distribution guidance per file: roughly 15% at 10, 20% at 9, 25% at 8, 20% at 7, 15% at 6, 5% at 4–5.
Be honest: a 1970s jazz record is rarely above 7 for this audience even if it is a masterpiece
(`Kind of Blue` = 8, `A Love Supreme` = 6). A viral 2020s pop album can be a 9 or 10.

## Validate

```
node scripts/validate-albums.mjs data/raw/<file>.json
```
