"""Cadastro, sedes, malhas e indicadores publicados pelo IBGE."""

import json
import sqlite3
import zipfile

from ..brazil import normalize_seats, normalize_series
from ..core.source import Source, SourceInfo

API = "https://servicodados.ibge.gov.br/api"
SEATS_URL = "https://geoftp.ibge.gov.br/organizacao_do_territorio/estrutura_territorial/localidades/Localidades_do_Brasil/2022/Localidades_Brasil_gpkg.zip"
SERIES = [("population", "6579", "9324", "2026"), ("census", "4714", "93|6318|614", "2022"), ("gdp", "5938", "37", "2023")]


class IBGE(Source):
    info = SourceInfo("ibge", "Cadastro, malhas e indicadores do IBGE", "IBGE", "https://www.ibge.gov.br/", "Dados abertos IBGE, com atribuição", "Cadastro atual; população estimada 2026; Censo 2022; PIB 2023.")

    def fetch(self, force=False):
        self.download(f"{API}/v1/localidades/estados", "states.json", force=force)
        self.download(f"{API}/v1/localidades/municipios", "municipalities.json", force=force)
        self.download(f"{API}/v4/malhas/paises/BR?formato=application/vnd.geo+json&qualidade=minima&intrarregiao=UF", "state_shapes.json", force=force)
        states = self.read("states.json")
        for state in sorted(states, key=lambda row: row["id"]):
            code = state["id"]
            self.download(f"{API}/v4/malhas/estados/{code}?formato=application/vnd.geo+json&qualidade=minima&intrarregiao=municipio", f"municipal_shapes/{code}.json", force=force)
        for key, table, variables, year in SERIES:
            self.download(f"{API}/v3/agregados/{table}/periodos/{year}/variaveis/{variables}?localidades=N6[all]|N3[all]|N1[1]", f"{key}_{year}.json", force=force)

    def read(self, name):
        return json.loads((self.raw_dir / name).read_text())

    def process(self):
        values = {}
        for key, table, variables, year in SERIES:
            values.update(normalize_series(self.read(f"{key}_{year}.json"), year))
        shapes = {}
        for state in self.read("states.json"):
            for feature in self.read(f"municipal_shapes/{state['id']}.json")["features"]:
                shapes[str(feature["properties"]["codarea"])] = feature["geometry"]
        return {"states": self.read("states.json"), "municipalities": self.read("municipalities.json"), "stateShapes": self.read("state_shapes.json"), "municipalShapes": shapes, "values": values}


class IBGESeats(Source):
    info = SourceInfo("ibge_seats", "Localidades do Brasil 2022", "IBGE", SEATS_URL, "Dados abertos IBGE, com atribuição", "Sedes municipais, capitais e Distrito Estadual de Fernando de Noronha; arquivo publicado em novembro de 2025.")

    def fetch(self, force=False):
        self.download(SEATS_URL, "2022/Localidades_Brasil_gpkg.zip", force=force, expect_binary=True)

    def process(self):
        dest = self.raw_dir / "2022" / "BR_localidades_2022.gpkg"
        with zipfile.ZipFile(self.raw_dir / "2022/Localidades_Brasil_gpkg.zip") as archive:
            with archive.open("BR_localidades_2022.gpkg") as src, dest.open("wb") as output:
                output.write(src.read())
        with sqlite3.connect(dest) as connection:
            connection.row_factory = sqlite3.Row
            rows = connection.execute("SELECT CD_MUN, CT_LOCALIDADE, SCT_LOCALIDADE, LAT_LOCALIDADE, LONG_LOCALIDADE FROM BR_localidades_2022").fetchall()
        return normalize_seats(rows)
