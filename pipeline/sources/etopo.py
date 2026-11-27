"""Elevação e profundidade reais do NOAA ETOPO1, com amostra a cada cinco minutos."""

import csv
import math

from ..core.source import Source, SourceInfo

URL = "https://coastwatch.pfeg.noaa.gov/erddap/griddap/etopo180.csv?altitude%5B(-34):5:(6)%5D%5B(-74):5:(-34)%5D"
FILE = "etopo_lat-34_6_lon-74_-34_stride5.csv"


class Etopo(Source):
    info = SourceInfo("etopo", "ETOPO1, modelo global de relevo", "NOAA NCEI, via ERDDAP", "https://www.ncei.noaa.gov/products/etopo-global-relief-model", "Domínio público, governo dos EUA", "Elevação e profundidade do ETOPO1 de 2009, grade original de um minuto, amostrada a cada cinco minutos (cerca de 9 km). Recorte 74°O a 34°O e 34°S a 6°N.")

    def fetch(self, force=False):
        self.download(URL, FILE, force=force)

    def process(self):
        samples = []
        with (self.raw_dir / FILE).open(newline="") as stream:
            rows = csv.reader(stream)
            next(rows)
            next(rows)
            for lat, lon, altitude in rows:
                values = tuple(float(value) for value in (lon, lat, altitude))
                if all(math.isfinite(value) for value in values):
                    samples.append(values)
        return samples
