#!/usr/bin/env python3
"""Download verified Wikimedia Commons thumbnails locally into Src/web/assets/thumbnails/."""

import os
import subprocess
import time

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(BASE_DIR, "web", "assets", "thumbnails")

THUMBNAILS = [
    (
        "uffizi.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d7/Florence%2C_Italy_-_panoramio_%28125%29.jpg/500px-Florence%2C_Italy_-_panoramio_%28125%29.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d7/Florence%2C_Italy_-_panoramio_%28125%29.jpg/330px-Florence%2C_Italy_-_panoramio_%28125%29.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "duomo.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c7/Cattedrale_di_Santa_Maria_del_Fiore_%E2%80%93_Il_Duomo_di_Firenze.jpg/500px-Cattedrale_di_Santa_Maria_del_Fiore_%E2%80%93_Il_Duomo_di_Firenze.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c7/Cattedrale_di_Santa_Maria_del_Fiore_%E2%80%93_Il_Duomo_di_Firenze.jpg/330px-Cattedrale_di_Santa_Maria_del_Fiore_%E2%80%93_Il_Duomo_di_Firenze.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "palazzo_rucellai.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Via_della_Vigna_Nuova_18%2C_palazzo_rucellai%2C_02%2C0.jpg/500px-Via_della_Vigna_Nuova_18%2C_palazzo_rucellai%2C_02%2C0.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Via_della_Vigna_Nuova_18%2C_palazzo_rucellai%2C_02%2C0.jpg/330px-Via_della_Vigna_Nuova_18%2C_palazzo_rucellai%2C_02%2C0.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "birth_of_venus.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Sandro_Botticelli_-_La_nascita_di_Venere_-_Google_Art_Project_-_edited.jpg/500px-Sandro_Botticelli_-_La_nascita_di_Venere_-_Google_Art_Project_-_edited.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Sandro_Botticelli_-_La_nascita_di_Venere_-_Google_Art_Project_-_edited.jpg/330px-Sandro_Botticelli_-_La_nascita_di_Venere_-_Google_Art_Project_-_edited.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "venus_of_urbino.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bb/Tiziano_-_Venere_di_Urbino_-_Google_Art_Project.jpg/500px-Tiziano_-_Venere_di_Urbino_-_Google_Art_Project.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/bb/Tiziano_-_Venere_di_Urbino_-_Google_Art_Project.jpg/330px-Tiziano_-_Venere_di_Urbino_-_Google_Art_Project.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "madonna_child_angels.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/42/Madonna_and_Child_with_two_Angels_%28by_Filippo_Lippi%29_%E2%80%93_Galleria_degli_Uffizi%2C_Florence.jpg/500px-Madonna_and_Child_with_two_Angels_%28by_Filippo_Lippi%29_%E2%80%93_Galleria_degli_Uffizi%2C_Florence.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/4/42/Madonna_and_Child_with_two_Angels_%28by_Filippo_Lippi%29_%E2%80%93_Galleria_degli_Uffizi%2C_Florence.jpg/330px-Madonna_and_Child_with_two_Angels_%28by_Filippo_Lippi%29_%E2%80%93_Galleria_degli_Uffizi%2C_Florence.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "fruit_and_insects.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f5/Rachel_Ruysch_-_Still-Life_with_Fruit_and_Insects_-_WGA20557.jpg/500px-Rachel_Ruysch_-_Still-Life_with_Fruit_and_Insects_-_WGA20557.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
        ],
    ),
    (
        "vigee_le_brun_self_portrait.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c1/Elisabeth_vig%C3%A9e_lebrun%2C_autoritratto%2C_1790.jpg/500px-Elisabeth_vig%C3%A9e_lebrun%2C_autoritratto%2C_1790.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
        ],
    ),
    (
        "donatello_david.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/f/f0/Donatello_-_David_-_Floren%C3%A7a.jpg/500px-Donatello_-_David_-_Floren%C3%A7a.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
        ],
    ),
    (
        "pontormo_entombment.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/58/Jacopo_Pontormo_-_Kreuzabnahme_Christi.jpg/500px-Jacopo_Pontormo_-_Kreuzabnahme_Christi.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/5/58/Jacopo_Pontormo_-_Kreuzabnahme_Christi.jpg/330px-Jacopo_Pontormo_-_Kreuzabnahme_Christi.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "pazzi_chapel.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ac/Florence%2C_Santa_Croce%2C_Cappella_dei_Pazzi%2C_1440s-70s.jpg/500px-Florence%2C_Santa_Croce%2C_Cappella_dei_Pazzi%2C_1440s-70s.jpg",
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ac/Florence%2C_Santa_Croce%2C_Cappella_dei_Pazzi%2C_1440s-70s.jpg/330px-Florence%2C_Santa_Croce%2C_Cappella_dei_Pazzi%2C_1440s-70s.jpg?utm_source=en.wikipedia.org&utm_campaign=api&utm_content=thumbnail",
        ],
    ),
    (
        "michelangelo_david.jpg",
        [
            "https://thumb.wikimedia.org/wikipedia/commons/thumb/2/2a/Accademia_David_Florence_04_2024_6058_5x7.jpg/500px-Accademia_David_Florence_04_2024_6058_5x7.jpg?utm_source=commons.wikimedia.org&utm_campaign=imageinfo&utm_content=thumbnail",
        ],
    ),
]


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    for fname, urls in THUMBNAILS:
        dest = os.path.join(OUT_DIR, fname)
        ok = False
        for url in urls:
            try:
                subprocess.check_call(
                    [
                        "curl",
                        "-fsSL",
                        "-m",
                        "20",
                        "-H",
                        "User-Agent: ItalyMap-SCAD/1.0 (https://localhost; educational project)",
                        url,
                        "-o",
                        dest,
                    ]
                )
                size = os.path.getsize(dest)
                if size > 4096:
                    print(f"OK   {fname:32s} ({size:,} bytes)")
                    ok = True
                    break
            except subprocess.CalledProcessError:
                continue
        if not ok:
            raise RuntimeError(f"Failed to download valid image for {fname}")
        time.sleep(0.25)


if __name__ == "__main__":
    main()
