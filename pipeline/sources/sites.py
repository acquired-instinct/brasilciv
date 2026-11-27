"""Fontes pontuais verificadas de IPHAN, Wikidata e ANP."""

import json
from pathlib import Path

from ..core import fetch
from ..core.source import Source, SourceInfo

IPHAN_URL = "https://geoserver.iphan.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=SICG%3Atg_bem_classificacao&outputFormat=application%2Fjson&srsName=EPSG%3A4326&cql_filter=id_bem+IN+%28113%2C4015%2C753%2C40%2C780%2C20%2C71%2C1057%2C648%2C33057%2C47394%29"
WIKIDATA_URL = "https://www.wikidata.org/w/api.php?action=wbgetentities&ids=Q6582098%7CQ79961%7CQ1328348%7CQ2337984%7CQ94923%7CQ10389750%7CQ82941%7CQ10343966%7CQ4155889%7CQ9054673%7CQ1434444%7CQ7777582%7CQ9092064%7CQ3304114&props=labels%7Cclaims&languages=pt%7Cen&format=json"
ANP_URL = "https://geomaps.anp.gov.br/geoserver/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=geoanp%3Aunidade_de_producao&outputFormat=application%2Fjson&srsName=EPSG%3A4326&count=1000&sortBy=COD_INSTALACAO"


class SitesSource(Source):
    def __init__(self, root, info, url, filename, offline=False):
        self.root, self.info, self.url, self.filename = Path(root), info, url, filename
        self._offline = offline

    @property
    def raw_dir(self):
        return self.root / "data/raw" / self.id

    @property
    def offline(self):
        return self._offline

    def fetch(self, force=False):
        previous_root, previous_offline = fetch.RAW, fetch.OFFLINE
        try:
            fetch.RAW, fetch.OFFLINE = self.root / "data/raw", self.offline
            self.download(self.url, self.filename, force=force)
        finally:
            fetch.RAW, fetch.OFFLINE = previous_root, previous_offline

    def process(self):
        return json.loads((self.raw_dir / self.filename).read_text())

    def metadata(self, as_of):
        manifest = json.loads((self.raw_dir / "manifest.json").read_text())
        return {"id": self.id, "title": self.info.title, "publisher": self.info.publisher,
                "url": self.info.homepage, "vintage": "Consulta em " + as_of,
                "license": self.info.license, "notes": self.info.description,
                "files": [{"path": self.filename, **manifest[self.filename]}]}


def fetch_site_sources(root, offline=False, as_of="2026-11-26", *, force=False):
    sources = [
        SitesSource(root, SourceInfo("iphan-sicg", "Bens materiais selecionados do SICG", "IPHAN", "https://sicg.iphan.gov.br/", "Licença não especificada no serviço; atribuição ao IPHAN", "Onze registros selecionados. Coordenadas do IPHAN em longitude e latitude; a data de cadastro não é a data de construção."), IPHAN_URL, "landmarks.json", offline),
        SitesSource(root, SourceInfo("wikidata", "Marcos selecionados da Wikidata", "Wikidata", "https://www.wikidata.org/", "CC0 para dados estruturados", "Três complementos do catálogo editorial. Coordenadas P625; o vínculo municipal foi conferido na malha do IBGE."), WIKIDATA_URL, "landmarks.json", offline),
        SitesSource(root, SourceInfo("anp-sites", "Instalações cadastradas na ANP", "ANP", "https://www.gov.br/anp/pt-br/assuntos/exploracao-e-producao-de-oleo-e-gas/dados-tecnicos/geomapsanp", "Sem restrições de acesso declaradas no WFS; atribuição à ANP", "Cadastro de instalações, não rastreamento ou comprovação de operação atual. Nomes de embarcações não definem município. Quantidades de processamento sem unidade não são apresentadas."), ANP_URL, "platforms.json", offline),
    ]
    payloads = []
    for source in sources:
        source.fetch(force=force)
        payloads.append(source.process())
    return {"iphan": payloads[0], "wikidata": payloads[1], "anp": payloads[2], "sources": [source.metadata(as_of) for source in sources]}
