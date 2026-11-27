"""Terra estrangeira adjacente ao Brasil, sem recorte dos Estados Unidos."""

import json

from ..core.geo import geojson_rings
from ..core.source import Source, SourceInfo

URL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_50m_admin_0_countries.geojson"
COUNTRIES = {"ARG", "BOL", "CHL", "COL", "ECU", "GUY", "PER", "PRY", "SUR", "URY", "VEN", "FRA"}


class NaturalEarth(Source):
    info = SourceInfo("natural_earth", "Natural Earth 1:50m, países", "Natural Earth", "https://www.naturalearthdata.com/", "Domínio público", "Limites internacionais, versão v5.1.2; somente terra estrangeira.")

    def fetch(self, force=False):
        self.download(URL, "v5.1.2/countries.geojson", force=force)

    def process(self):
        features = json.loads((self.raw_dir / "v5.1.2/countries.geojson").read_text())["features"]
        return [geojson_rings(f["geometry"]) for f in features if f["properties"]["ADM0_A3"] in COUNTRIES]
