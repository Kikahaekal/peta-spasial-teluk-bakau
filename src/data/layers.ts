import type { GeoData } from '../types/geo'

export const IMPORT_FILES = [
  'BANGUNAN.geojson',
  'DANAU.geojson',
  'DATA_PERIKANAN_TANGKAP.geojson',
  'FASILITAS_INFRASTRUKTUR.geojson',
  'JALAN.geojson',
  'ODTW.geojson',
]

export const LAYER_COLORS = [
  '#bc8252',
  '#429b9a',
  '#d58a46',
  '#8172ad',
  '#71877a',
  '#cf6c68',
]

const IMPORT_LAYER_NAMES: Record<string, string> = {
  'BANGUNAN.geojson': 'Bangunan',
  'DANAU.geojson': 'Danau',
  'DATA_PERIKANAN_TANGKAP.geojson': 'Data Perikanan Tangkap',
  'FASILITAS_INFRASTRUKTUR.geojson': 'Fasilitas Infrastruktur',
  'JALAN.geojson': 'Jalan',
  'ODTW.geojson': 'Objek Daya Tarik Wisata',
}

export function getLayerNameFromFilename(filename: string) {
  const knownName = IMPORT_LAYER_NAMES[filename.toUpperCase()]
  if (knownName) return knownName

  const baseName = filename.replace(/\.(geo)?json$/i, '')
  return baseName
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
}

export function getGeoDataName(geojson: GeoData, fallback: string) {
  if (typeof geojson.name === 'string' && geojson.name.trim()) {
    return geojson.name.trim().replace(/_+/g, ' ').replace(/\s+/g, ' ')
  }

  const properties = geojson.features[0]?.properties
  const keys = new Set(Object.keys(properties ?? {}))
  if (keys.has('Alat_Tangk')) return 'Data Perikanan Tangkap'
  if (keys.has('Kelas') && keys.has('Kondisi')) return 'Fasilitas Infrastruktur'
  if (keys.has('SHAPE_Leng') || keys.has('Panjang_m_')) return 'Jalan'
  if (keys.has('fid_1') && keys.has('label')) return 'Danau'
  if (keys.has('area_m2') && keys.has('Id')) return 'Bangunan'
  if (keys.has('REMARK')) return 'Objek Daya Tarik Wisata'

  return fallback
}

export function isFeatureCollection(value: unknown): value is GeoData {
  if (!value || typeof value !== 'object') return false
  const collection = value as { type?: unknown; features?: unknown }
  return collection.type === 'FeatureCollection' && Array.isArray(collection.features)
}

export async function readPublicGeoJson(filename: string): Promise<GeoData> {
  const response = await fetch(`/data/${filename}`)
  if (!response.ok) {
    throw new Error(`Gagal membaca ${filename} (HTTP ${response.status}).`)
  }

  const payload: unknown = await response.json()
  if (!isFeatureCollection(payload)) {
    throw new Error(`Format ${filename} bukan GeoJSON FeatureCollection yang valid.`)
  }

  return payload
}
