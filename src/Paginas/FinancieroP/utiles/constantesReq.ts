/**
 * Constantes del formulario de requisiciones (FORM-CPR-011).
 * Puerto de views-requisiciones.js del módulo externo (CEDIS, bancos, tope
 * de adjuntos de cotización).
 */

/** CEDIs propios para el lugar de entrega (el original permitía «Otro…» a mano). */
export const CEDIS_INTEGRA_ENTREGA = [
  'CEDI Montevideo',
  'CEDI Funza (San Diego)',
  'CEDI Galapa (Barranquilla)',
  'CEDI Yumbo (Cali)',
  'CEDI Girardota (Medellín)',
  'CEDI Bucaramanga',
] as const;

export const OTRO_LUGAR_ENTREGA = '__OTRO__';

/** Catálogo de bancos colombianos para el datalist del proveedor nuevo. */
export const BANCOS_COLOMBIA = [
  'Bancolombia', 'Davivienda', 'Banco de Bogotá', 'BBVA', 'Banco Caja Social',
  'Nequi', 'Daviplata', 'Banco de Occidente', 'Banco Popular', 'Banco AV Villas',
  'Scotiabank Colpatria', 'Itaú', 'Banco Agrario', 'Banco GNB Sudameris',
  'Banco Pichincha', 'Banco Falabella', 'Lulo Bank', 'Nu Colombia', 'Bancoomeva',
  'Banco Finandina', 'Banco Serfinanza', 'Citibank', 'Coopcentral', 'Confiar',
  'Bancamía', 'Banco Mundo Mujer', 'Banco W',
] as const;

export const TIPOS_CUENTA = ['Ahorros', 'Corriente'] as const;

/** Tope del original: cada cotización adjunta máximo 500 KB. */
export const MAX_KB_COTIZACION = 500;
export const MAX_BYTES_COTIZACION = MAX_KB_COTIZACION * 1024;

/** Tipos de documento tipados de los adjuntos del módulo (espejo del backend). */
export const TIPO_DOC_RUT = 'rut';
export const TIPO_DOC_CERT_BANCARIA = 'cert_bancaria';
export const TIPO_DOC_CAMARA = 'camara_comercio';
export const TIPO_DOC_COTIZACION = 'cotizacion';

/** Matriz oficial de 4 tablas para ARMAR el centro de costo por segmentos:
 *  código de 7 dígitos = Nivel(2) + Mayor(1) + Grupo(2) + Clase(2).
 *  Puerto literal de CC_TABLAS_DEFAULT de views-requisiciones.js (el original
 *  permitía editarla en configuración; aquí es fija). */
export const CC_SEGMENTOS: Record<'nivel' | 'mayor' | 'grupo' | 'clase', Record<string, string>> = {
  nivel: {
    '01': 'BOGOTA', '02': 'CALI', '03': 'MEDELLIN', '04': 'BARRANQUILLA',
    '05': 'BUCARAMANGA', '06': 'PEREIRA', '07': 'CARTAGENA', '08': 'SANTA MARTA',
    '09': 'POPAYAN', '10': 'BUENAVENTURA', '11': 'TUNJA', '12': 'IBAGUE',
    '13': 'SOGAMOSO', '14': 'CUCUTA', '15': 'ARMENIA', '16': 'NACIONAL',
    '17': 'BARRANCABERMEJA', '18': 'COTA', '19': 'FUNZA', '20': 'GALAPA',
    '21': 'MONTERIA', '22': 'MOSQUERA', '23': 'TOCANCIPA', '24': 'VILLAVICENCIO',
    '25': 'YUMBO', '26': 'GIRARDOTA', '27': 'CHIA',
  },
  mayor: {
    '0': 'GENERAL', '1': 'CARGA MASIVA', '2': 'ALMACENAMIENTO',
    '3': 'MENSAJERIA', '4': 'S.O CURRIER / TG EXPRESS', '5': 'PAQUETEO',
  },
  grupo: {
    '01': 'ADMINISTRACION', '02': 'COMERCIAL', '03': 'FINANCIERO',
    '04': 'OPERACIONES CARGA', '05': 'OPERACIONES MENSAJERIA',
    '06': 'OPERACIONES ALMACENAMIENTO', '07': 'TALENTO HUMANO', '08': 'CALIDAD',
    '09': 'TECNOLOGIA', '10': 'SEGURIDAD', '11': 'INFRAESTRUCTURA',
    '12': 'SERVICIO AL CLIENTE', '13': 'INNOVACION',
  },
  clase: {
    '00': 'GENERAL', '01': 'FRESENIUS KABI COLOMBIA SAS',
    '02': 'ENTIDAD PROMOTORA DE SALUD EPS FAMISANAR', '04': 'CLARO',
    '05': 'COLOMBIANA DE COMERCIO S.A (ALKOSTO)',
    '06': 'COOPERATIVA NACIONAL DE DROGUISTAS DETALLISTAS / COOPIDROGAS',
    '07': 'HALLIBURTON LATIN AMERICAN S R L SUCURSAL COLOMBIA',
    '08': 'MUNICIPIO DE TUNJA', '09': 'FRESENIUS MEDICAL CARE SAS',
    '10': 'INTER RAPIDISIMO S.A', '11': 'FALABELLA.COM / LINIO COLOMBIA',
    '12': 'BANCO AV VILLAS', '13': 'OTROS', '14': '472', '15': 'MINISO',
    '16': 'LABORATORIOS LEGRAND S.A.', '17': 'HENKEL / IMILE', '19': 'DISFARMA',
    '20': 'DAVITA', '21': 'DISTRIBUIDORA COMTEK', '22': 'ORTOPEDICOS FUTURO',
    '23': 'QUIMICA AVANZADA', '24': 'CONGRUPO', '25': 'DISPAPELES',
    '26': 'TEXMODA S.A.S.', '27': 'CAJACOPI / DH COLOMBIA SAS',
    '28': 'CENTURY SPORTS S A S', '29': 'DAGALCO SAS',
    '30': 'TIENDAS MEDICAS ESPECIALIZADAS SAS', '31': 'ANRUI HEALTH GROUP S.A.S',
  },
};

/** Códigos directos autorizados (vehículos propios) fuera de la matriz de 7 dígitos. */
export const CC_DIRECTOS: readonly { codigo: string; nombre: string }[] = [
  { codigo: 'OK629', nombre: 'VEHICULO PROPIO' },
  { codigo: 'OK630', nombre: 'VEHICULO PROPIO' },
  { codigo: 'OK631', nombre: 'VEHICULO PROPIO' },
  { codigo: 'OK632', nombre: 'VEHICULO PROPIO' },
  { codigo: 'OK633', nombre: 'VEHICULO PROPIO' },
  { codigo: 'ZN900', nombre: 'VEHICULO PROPIO' },
];

/** Resuelve el nombre de un centro de costo por la matriz de 4 segmentos
 *  (puerto de reqCCNombre, parte 2). Solo códigos numéricos de 6-7 dígitos
 *  (o 9: los quita el original por delante). null si algún segmento no existe. */
export function nombreCCPorSegmentos(codigo: string): string | null {
  const limpio = String(codigo ?? '').replace(/[\s-]/g, '');
  if (!/^\d+$/.test(limpio)) return null;
  const base = limpio.length === 9 ? limpio.slice(2) : limpio;
  if (base.length < 6 || base.length > 7) return null;
  const c7 = base.padStart(7, '0');
  const seg: (string | undefined)[] = [
    CC_SEGMENTOS.nivel[c7.slice(0, 2)],
    CC_SEGMENTOS.mayor[c7.slice(2, 3)],
    CC_SEGMENTOS.grupo[c7.slice(3, 5)],
    CC_SEGMENTOS.clase[c7.slice(5, 7)],
  ];
  if (seg.some((s) => !s)) return null;
  return seg.join(' ');
}

/** Título-case de banco («BANCOLLOMBIA» → «Bancolombia»). Puerto de formatearNombreBanco. */
export function formatearNombreBanco(raw: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(bbva|itau|nu)$/i.test(s)) return s.toUpperCase();
  return s.replace(/\b([a-záéíóúüñ])/g, (_, c: string) => c.toUpperCase());
}

/** NIT sin DV ni separadores. Puerto de reqCleanNitSinDV. */
export function nitSoloDigitos(raw: string): string {
  return String(raw || '').trim().replace(/\s*[-–]\s*\d\s*$/, '').replace(/\D/g, '');
}
