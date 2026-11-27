"""Biomas naturais do IBGE, edição de 2025."""

import struct
import zipfile

from ..core.source import Source, SourceInfo

URL = "https://geoftp.ibge.gov.br/informacoes_ambientais/estudos_ambientais/biomas/vetores/2025_Biomas-e-Sistema-Costeiro-Marinho-do-Brasil-1-250000_shp.zip"
FILE = "2025_Biomas-e-Sistema-Costeiro-Marinho-do-Brasil-1-250000_shp.zip"
LAYER = "lml_bioma_e250k_v20250911_A"


def read_polygon_shapefile(stream):
    stream.read(100)
    polygons = []
    while header := stream.read(8):
        _, words = struct.unpack(">2i", header)
        body = stream.read(words * 2)
        shape_type = struct.unpack_from("<i", body)[0]
        if shape_type not in (5, 15):
            raise ValueError(f"Tipo shapefile de bioma inválido: {shape_type}")
        num_parts, num_points = struct.unpack_from("<2i", body, 36)
        parts = struct.unpack_from(f"<{num_parts}i", body, 44)
        offset = 44 + num_parts * 4
        points = list(struct.iter_unpack("<2d", body[offset:offset + num_points * 16]))
        stops = list(parts[1:]) + [num_points]
        polygons.append([points[start:stop] for start, stop in zip(parts, stops)])
    return polygons


def read_dbf(stream):
    header = stream.read(32)
    count, header_size, record_size = struct.unpack_from("<IHH", header, 4)
    descriptors = stream.read(header_size - 32)
    fields = []
    for offset in range(0, len(descriptors) - 1, 32):
        field = descriptors[offset:offset + 32]
        fields.append((field[:11].split(b"\0")[0].decode("ascii"), field[16]))
    records = []
    for _ in range(count):
        data = stream.read(record_size)
        if data[0] == ord("*"):
            raise ValueError("Registro excluído na tabela de biomas")
        offset = 1
        record = {}
        for name, length in fields:
            record[name] = data[offset:offset + length].decode("utf-8").strip()
            offset += length
        records.append(record)
    return records


class IBGEBiomes(Source):
    info = SourceInfo("ibge_biomes", "Biomas e Sistema Costeiro-Marinho do Brasil 2025", "IBGE", URL, "Dados abertos IBGE, com atribuição", "Biomas naturais, escala 1:250.000, edição 2025 em SIRGAS 2000. Esses polígonos não medem a cobertura atual do solo.")

    def fetch(self, force=False):
        self.download(URL, FILE, force=force, expect_binary=True)

    def process(self):
        with zipfile.ZipFile(self.raw_dir / FILE) as archive:
            with archive.open(LAYER + ".shp") as stream:
                polygons = read_polygon_shapefile(stream)
            with archive.open(LAYER + ".dbf") as stream:
                records = read_dbf(stream)
        if len(polygons) != len(records) or len(records) != 6:
            raise ValueError("Cobertura de biomas difere dos seis códigos oficiais")
        return [{"id": int(record["CD_BIOMA"]), "name": record["NM_BIOMA"], "rings": rings} for record, rings in zip(records, polygons)]
