'use client';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList, ReferenceLine, Customized, BarChart, Bar, Cell } from 'recharts';
// (2026-11-05) XLSX (SheetJS, ~90KB gz) SOLO se usa en los botones de Excel:
// import dinámico al clic — ya no viaja en la carga inicial del dashboard.
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { FaUserCircle, FaChevronDown, FaSignOutAlt, FaChartBar, FaUpload,
         FaMapMarkerAlt, FaTruck, FaUserCheck, FaClock, FaInfoCircle,
         FaCalendarCheck, FaExclamationTriangle } from 'react-icons/fa';
import { LOGO_INTEGRA } from '@/Funciones/logoIntegra';
import { conAuth } from '@/Funciones/ApiPedidos/http';
import { obtenerCliente } from '../clientes';
import '@/Componentes/IndicadoresChrome/estilos.css';
// (2026-11-10) Camión Lottie de marca para la espera de la consulta de guía.
import CamionCargando from '@/Componentes/CamionCargando';
// (2026-11-19) Telemetría de uso del portal: beacons fire-and-forget.
import { registrarEvento } from './telemetria';
import './estilos.css';

// Perfiles que pueden cargar el Excel de citas (plan B del OT). Espejo de
// PERFILES_CARGA_CITAS del backend (indicadores_cliente.py).
const PERFILES_CARGA_CITAS = ['ADMIN', 'ANALISTA', 'COORDINADOR', 'CONTROL'];

// (2026-12-11) El backend exige Bearer JWT en TODO /indicadores-cliente: el
// wrapper inyecta el token del login en cada consulta del dashboard.
const fetchAuth = (url: string, init?: RequestInit): Promise<Response> =>
  fetch(url, { ...init, headers: conAuth(init?.headers) });

/** Skeleton de un gráfico: título + subtítulo + barras shimmer con alturas
 *  variadas que anticipan el contenido. `bajo` para el gráfico OT (320px). */
const SkeletonGrafico: React.FC<{ bajo?: boolean }> = ({ bajo }) => (
  <div className="DC-skelCard">
    <div className="DC-skel DC-skelTitulo" />
    <div className="DC-skel DC-skelSub" />
    <div className={`DC-skelGrafico ${bajo ? 'DC-skelGraficoBajo' : ''}`}>
      {Array.from({ length: bajo ? 9 : 12 }, (_, i) => (
        <div key={i} className="DC-skelBarra" />
      ))}
    </div>
  </div>
);

/** Skeleton del tacómetro del portal: título + subtítulo + dial shimmer
 * (semicírculo grande que anticipa el velocímetro). */
const SkeletonTacometro: React.FC = () => (
  <div className="DC-skelCard">
    <div className="DC-skel DC-skelTitulo" />
    <div className="DC-skel DC-skelSub" />
    <div className="DC-skel DC-skelDial" />
  </div>
);

/** (2026-11-03) Tipos de servicio del Excel real (fórmula BB) — opciones del
 * filtro «Tipo servicio». Espejo de TIPOS_SERVICIO_OT del backend. */
const TIPOS_SERVICIO = [
  'CARGA',
  'SERVICIO TECNICO',
  'RECOLECCION',
  'DEVOLUCION',
  'MUESTRA DE CALIDAD',
] as const;

/** Buscador de destinatarios con estado PROPIO: cada tecla re-renderiza
 * solo este componente (antes escribía en el estado del dashboard y cada
 * letra re-renderizaba TODOS los gráficos — se sentía lento). Avisa al padre
 * ya debounced (350 ms) con el texto estable. */
const InputDestinatario: React.FC<{ onEstable: (v: string) => void }> = ({ onEstable }) => {
  const [texto, setTexto] = useState('');
  const onEstableRef = useRef(onEstable);
  onEstableRef.current = onEstable;
  useEffect(() => {
    const t = setTimeout(() => onEstableRef.current(texto), 350);
    return () => clearTimeout(t);
  }, [texto]);
  return (
    <div className="DC-destBuscar">
      <span aria-hidden="true">🔎</span>
      <input
        type="text"
        placeholder="Buscar destinatario (mín. 5 letras)"
        value={texto}
        onChange={e => setTexto(e.target.value)}
        autoFocus
      />
      {texto && (
        <button type="button" className="DC-destBuscarX" onClick={() => setTexto('')} title="Limpiar búsqueda">✕</button>
      )}
    </div>
  );
};

type SerieCajas = { periodo: string; cajas: number; vehiculos: number };

type ApiResponse = {
  success: boolean;
  data?: { cliente: string; mensual: SerieCajas[]; diario: SerieCajas[]; anios: number[] };
  error?: string;
};

// Informe de guías TMS (PostgreSQL puro desde 2026-10-29: todo sale de
// informe_guias_tms — sin Mongo, sin consecutivo de vehículo ni cajas).
type FilaGuia = {
  guia: string;
  // (2026-10-31) Nombre del cliente en el TMS — distingue Kabi de FK Servicio
  // Técnico en los Excel (etiquetas del filtro «Cliente interno»).
  nombre_cliente: string | null;
  planilla: string | null;      // n° de planilla del TMS (null si '0'/vacía)
  ciudad_destino: string | null;
  destinatario: string | null;
  servicio: string | null;
  piezas: number | null;
  kilos: number | null;
  estado: string | null;        // canónico; null si el TMS trajo basura
  estado_crudo: string | null;  // valor original del TMS (diagnóstico/export)
  // (2026-10-30) Novedad del TMS (columna `novedad` de informe_guias_tms):
  // texto crudo del evento («ENTREGA DIGITALIZADA», «REHUSADO»…). Distinta de
  // la novedad JUSTIFICADA (novedades_ot) — viaja aparte para el Excel.
  novedad_tms?: string | null;
  fecha_emision: string | null;
  fecha_entrega: string | null;
  fecha_digitalizacion: string | null;
  // TEXT crudo del TMS ('D/M/YYYY' cuando la operación digita; basura histórica
  // también) — el backend la parsea para el OT pero viaja tal cual.
  fecha_cita: string | null;
  // (2026-11-25) La cita con la que SE JUZGÓ la guía (manual de /CitasEntrega
  // o citas_agendadas; ISO 'YYYY-MM-DD'). La del TMS (fecha_cita) NO se usa
  // para el veredicto — con origen CITA esta es la fecha que debe verse.
  fecha_cita_usada?: string | null;
  // On Time: emisión vs fecha promesa (CITA si es servible, si no emisión +
  // promesa_entrega_dias hábiles del destino en Tarifas). ot=1/0/null.
  fecha_promesa: string | null;
  origen_promesa: 'CITA' | 'PROMESA' | null;
  dias_habiles: number | null;
  ot: number | null;
  // (2026-10-29) Novedad justificada (gestión en /NovedadesOT): si existe, la
  // guía cuenta en el segmento «Cumplieron con novedad» y suma al % OT como
  // cumplida (numerador y denominador).
  novedad?: {
    causal: string;
    justificacion: string;
    usuario?: string;
    nombre?: string;
    fecha?: string;
  } | null;
  // (2026-10-31) Lógica OT del Excel real: clasificación y veredicto.
  tipo_servicio?: string;      // SERVICIO TECNICO | CARGA | RECOLECCION | DEVOLUCION | MUESTRA DE CALIDAD
  tipo_st?: string;            // ENVIO DIRECTO | RECOLECCION | NO ES ST
  ruta?: string;               // URBANO | NACIONAL
  dias_promesa?: number | null;
  cumple_novedad?: boolean;    // novedad del TMS: auto-cumple
  // (2026-11-10) Guía EN CURSO (sin fecha de entrega): segmento Pendientes,
  // fuera del % OT (ot viaja null).
  ot_pendiente?: boolean;
  ot_pendiente_vencida?: boolean;
  // (2026-11-10) Guía ANULADA (estado del informe o detectada por el WS de
  // Siscore en vivo): auto-cumple como «Con novedad».
  anulada?: boolean;
  // (2026-11-11) DEVOLUCIÓN TOTAL (novedad del informe TMS: la carga volvió
  // completa al remitente): auto-cumple como «Con novedad».
  devolucion_total?: boolean;
  // (2026-12-18) Hora de llegada del vehículo (columna « Hora  Llegada » del
  // informe TMS, la carga el Bot 001) y marca INFORMATIVA de que llegó
  // después del cierre de la franja (regla final: el OT ajustado mide por
  // DÍA — esta marca NO cambia el veredicto, solo chips/columnas/Excel).
  hora_llegada?: string | null;
  no_cumplio_cita?: boolean;
  // Franja de la cita manual TAL COMO SE JUZGÓ ('07:00–10:00', gabela incluida)
  franja_cita?: string | null;
  // (2026-12-18) OT ÁCIDO — veredicto SIN el ajuste de la cita (contra la
  // promesa de tarifa) y la fecha de esa promesa antes de que la cita la pise.
  ot_acido?: number | null;
  ot_acido_vencida?: boolean;
  fecha_promesa_tarifa?: string | null;
};

type ResumenGuias = {
  total_guias: number;
  total_planillas: number;
  entregadas: number;
  en_proceso: number;
  sin_info: number; // estados basura del TMS (no reconocidos)
  por_estado: Record<string, number>;
  ot_cumplen: number;
  ot_no_cumplen: number;
  // (2026-12-18) Entregadas el día de la cita pero fuera de la franja horaria
  // — incumplimiento evaluable (incluido en ot_pct).
  ot_no_cumplen_cita?: number;
  ot_justificadas: number;
  // (2026-12-18) Estado propio «Devolución total» (cumple) — card de Operación.
  ot_devolucion_total?: number;
  // (2026-12-18) Gemelos ácidos — toggle global «OT ajustado/ácido».
  ot_acido_cumplen?: number;
  ot_acido_no_cumplen?: number;
  ot_acido_no_cumplen_cita?: number;
  ot_acido_pct?: number | null;
  ot_no_evaluables: number;
  // (2026-11-10) Guías EN CURSO (sin fecha de entrega) — segmentos Pendientes,
  // ambos fuera del % OT.
  ot_pendientes?: number;
  ot_pendientes_vencidas?: number;
  ot_pct: number | null;
  // (2026-10-31) Cards de la pestaña Operación: distintos sobre las guías
  // ENTREGADAS del período filtrado.
  destinatarios_atendidos?: number;
  ciudades_atendidas?: number;
  // (2026-12-21) Card «Cumplimiento de citas»: entregadas con cita juzgadas
  // CON FRANJA (veredicto cumplió / no_dia / no_franja).
  citas_total?: number;
  citas_cumplen?: number;
  // (2026-12-30) Cumplen por novedad justificada (amparan la cita) — van
  // DENTRO de citas_cumplen; informativo para el sub de la card.
  citas_amparadas?: number;
  citas_no_cumplen_dia?: number;
  citas_no_cumplen_franja?: number;
  citas_pct?: number | null;
};

type PaginacionGuias = { pagina: number; limite: number; total: number; hay_mas: boolean };

// Bucket del gráfico OT — lo agrega el BACKEND (misma pasada que la tabla).
// (2026-10-31) Bucket = FECHA DE EMISIÓN; segmentos = VEREDICTOS del Excel
// real y cualquier novedad auto-cumple. (2026-11-10) Las guías EN CURSO van
// a pendientes/pendientesVencidas y quedan FUERA de evaluables (no cuentan
// en el % OT).
type BucketOT = {
  periodo: string;
  cumplieron: number;
  noCumplieron: number;
  noCumplieronCita?: number; // solo con OT ácido (medición estricta por franja)
  conNovedad: number;
  devolucionTotal?: number; // estado propio (antes metido en «Con novedad»)
  pendientes: number;
  pendientesVencidas: number;
  noAplica: number;
  evaluables: number;
  total: number;
};

// (2026-10-30) ¿Viewport móvil? — para elegir el render adaptado de los
// gráficos OT-por-campo (lista táctil en móvil, recharts en escritorio).
const useEsMovil = () => {
  const [es, setEs] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const fn = () => setEs(mq.matches);
    mq.addEventListener('change', fn);
    return () => mq.removeEventListener('change', fn);
  }, []);
  return es;
};

// Definición única de los segmentos del gráfico OT (orden de la pila, color,
// etiqueta y explicación para title/tooltip) — barras, leyenda y tooltip.
// (2026-10-31) Segmentos de VEREDICTO (lógica del Excel real); «Con novedad»
// auto-cumple. (2026-11-10) Las guías EN CURSO (sin fecha de entrega) pasan a
// «Pendientes»/«Pendientes vencidas» y NO cuentan en el % OT.
// (2026-12-30) «Con novedad» → «Cumplido con novedad», en VERDE claro (#4ADE80,
// distinto del #16A34A de Cumplieron) y PEGADO a Cumplieron en la pila (a
// pedido del área: es un cumplimiento, no un estado al lado del incumplimiento).
const SEGMENTOS_OT: { clave: keyof BucketOT; color: string; etiqueta: string; explica: string }[] = [
  { clave: 'cumplieron', color: '#16A34A', etiqueta: 'Cumplieron', explica: 'Entregadas dentro de la cita o la fecha promesa' },
  { clave: 'conNovedad', color: '#4ADE80', etiqueta: 'Cumplido con novedad', explica: 'Con novedad del TMS, justificada (/Novedades OT) o guía ANULADA: cuentan como cumplidas en el % OT' },
  { clave: 'noCumplieron', color: '#DC2626', etiqueta: 'No cumplieron', explica: 'Entregadas después de la cita/promesa' },
  { clave: 'devolucionTotal', color: '#0E7490', etiqueta: 'Devolución total', explica: 'La carga volvió completa al remitente: cuenta como cumplida en el % OT (estado propio desde 2026-12-18 — antes iba dentro de «Con novedad»)' },
  { clave: 'pendientes', color: '#F59E0B', etiqueta: 'Pendientes', explica: 'En curso sin fecha de entrega, aún dentro de la cita/promesa (no cuentan en el % OT)' },
  { clave: 'pendientesVencidas', color: '#EA580C', etiqueta: 'Pendientes vencidas', explica: 'En curso que ya pasó su cita/promesa sin entrega (no cuentan en el % OT)' },
  { clave: 'noAplica', color: '#9CA3AF', etiqueta: 'No aplica', explica: 'Sin promesa evaluable (no cuentan en el % OT)' },
];

// (2026-11-11) El manifiesto VIGENTE que devuelve Monitor no siempre es el
// viaje de las guías consultadas (la placa puede estar despachada para OTRO
// cliente). `coincide_guia=false` = ninguna guía del vehículo aparece en el
// `clientreferencenumber` de las remesas del manifiesto. En ese caso el
// CLIENTE externo NO ve nada de Monitor; los perfiles internos habilitados
// para el portal lo ven con el aviso «posible carro sin planillar».
// (2026-11-11: +OPERATIVO, que entró al portal el mismo día)
// (2026-11-30: + el adicional VISUALIZADOR, por-USUARIO en perfiles_adicionales)
const PERFILES_PORTAL_INTERNO = ['ADMIN', 'VISUALIZADOR', 'ANALISTA', 'OPERATIVO'];
const ocultarMonitorSinCoincidencia = (vh: unknown, perfil?: string, esVisualizadorAdicional?: boolean) =>
  (vh as { coincide_guia?: boolean } | null)?.coincide_guia === false
  && !PERFILES_PORTAL_INTERNO.includes((perfil || '').toUpperCase())
  && !esVisualizadorAdicional;


// (2026-10-30) OT agregado por un campo PG (ciudad_destino / destinatario)
// para las barras horizontales del portal de clientes — mismos conteos del
// % OT («con novedad» cuentan como cumplidas).
// (2026-12-19) + conteos NO evaluables (pendientes/pendientes_vencidas/
// no_aplica) y `pct: null` para grupos sin entregas juzgadas (solo en curso).
type OTPorCampo = {
  clave: string;
  cumplieron: number;
  no_cumplieron: number;
  no_cumplieron_cita?: number; // solo con OT ácido
  con_novedad: number;
  devolucion_total?: number;
  pendientes?: number; // en curso aún dentro de la cita/promesa
  pendientes_vencidas?: number; // en curso con cita/promesa vencida
  no_aplica?: number; // sin promesa evaluable
  evaluables: number;
  total: number;
  pct: number | null;
};

type InformeGuiasResponse = {
  success: boolean;
  data?: {
    cliente: string;
    grupos?: string[];
    filas: FilaGuia[];
    resumen: ResumenGuias;
    serie_mensual?: BucketOT[];
    serie_diaria?: BucketOT[];
    // (2026-12-18) Serie por fecha de promesa (segundo gráfico OT).
    serie_mensual_promesa?: BucketOT[];
    serie_diaria_promesa?: BucketOT[];
    // (2026-12-18) Serie del OT ácido (antes del ajuste de la cita).
    serie_mensual_acida?: BucketOT[];
    serie_diaria_acida?: BucketOT[];
    ot_por_ciudad?: OTPorCampo[];
    ot_por_destinatario?: OTPorCampo[];
    ot_por_ciudad_acida?: OTPorCampo[];
    ot_por_destinatario_acida?: OTPorCampo[];
    paginacion?: PaginacionGuias;
    advertencia?: string | null;
  };
  error?: string;
};

type FilasGuiasResponse = {
  success: boolean;
  data?: { cliente: string; filas: FilaGuia[]; paginacion: PaginacionGuias };
  error?: string;
};

// (2026-11-10) Guías EN CURSO del cliente (segmentos Pendientes / Pendientes
// vencidas del OT) para la pestaña Operación del portal — endpoint /pendientes.
// `dias_vs_limite` = días calendario HOY − límite (>0 retraso, <0 aún en plazo,
// null sin cita ni promesa evaluable); el límite es la CITA con la que se juzga
// (manual de /CitasEntrega o agendada) y si no hay, la fecha promesa.
type FilaPendiente = {
  guia: string;
  nombre_cliente: string | null;
  planilla: string | null;
  destinatario: string | null;
  ciudad_destino: string | null;
  estado: string | null;
  estado_crudo: string | null;
  tipo_servicio?: string | null;
  fecha_emision: string | null;
  fecha_cita_tms: string | null;
  fecha_cita_usada: string | null;
  fecha_promesa: string | null;
  origen_limite: 'CITA' | 'PROMESA' | null;
  dias_vs_limite: number | null;
  // (2026-12-21) Solo en la sección 'citas' (entregadas con cita): la entrega,
  // la franja/hora con que se midió y el veredicto del cumplimiento.
  fecha_entrega?: string | null;
  franja_cita?: string | null;
  hora_llegada?: string | null;
  veredicto_cita?: 'cumplio' | 'no_dia' | 'no_franja' | null;
  // (2026-12-30) Novedad que AMPARA la cita (justificada /NovedadesOT o TMS):
  // cuenta como cumplida en el % aunque el veredicto crudo diga lo contrario.
  amparada_novedad?: boolean;
  degradada?: boolean;
  dias_vs_cita?: number | null;
};

type PendientesResponse = {
  success: boolean;
  data?: { cliente: string; vencidas: FilaPendiente[]; pendientes: FilaPendiente[]; no_aplica: FilaPendiente[]; devoluciones?: FilaPendiente[]; citas?: FilaPendiente[]; generado: string };
  detail?: string;
};

// (2026-11-10) Secciones de guías en curso de la pestaña Operación.
// (2026-12-18) + 'devoluciones' (card ↩ de devoluciones totales); 'no_aplica'
// sigue llegando del backend pero YA NO tiene card (pedido del área).
// (2026-12-21) + 'citas' (card 📅 Cumplimiento de citas — TODAS las
// entregadas con cita del filtro, con veredicto).
type SeccionPend = 'vencidas' | 'pendientes' | 'no_aplica' | 'devoluciones' | 'citas';

// (2026-11-10, tarde) Columnas de las tablas de pendientes: TODAS ordenables
// (clic encabezado asc → desc → orden del backend). `clave` alimenta
// valorOrdenPend. «No aplica» no lleva columna de días (no tiene límite
// evaluable, que es justamente su definición).
const COLUMNAS_PEND = (seccion: SeccionPend): { clave: string; etiqueta: string; title?: string }[] => [
  { clave: 'guia', etiqueta: 'Guía' },
  { clave: 'destinatario', etiqueta: 'Destinatario' },
  { clave: 'ciudad', etiqueta: 'Ciudad' },
  { clave: 'emision', etiqueta: 'F. Emisión' },
  { clave: 'limite', etiqueta: 'Cita / Promesa', title: 'Fecha con la que se juzga: la CITA de entrega (manual o agendada) si hay; si no, la fecha promesa' },
  ...(seccion !== 'no_aplica'
    ? [{ clave: 'dias', etiqueta: seccion === 'vencidas' ? 'Retraso' : seccion === 'devoluciones' ? 'Días vs límite' : 'Vence', title: seccion === 'vencidas' ? 'Días de retraso vs la cita o la fecha promesa' : seccion === 'devoluciones' ? 'Días de la devolución vs la cita o fecha promesa (informativo)' : 'Tiempo restante hasta su cita o fecha promesa' }]
    : []),
  { clave: 'estado', etiqueta: 'Estado' },
];

// (2026-12-21) Columnas de la tabla de «Cumplimiento de citas»: TODAS las
// entregadas con cita del filtro con su veredicto (con franja).
const COLUMNAS_CITAS: { clave: string; etiqueta: string; title?: string }[] = [
  { clave: 'guia', etiqueta: 'Guía' },
  { clave: 'destinatario', etiqueta: 'Destinatario' },
  { clave: 'ciudad', etiqueta: 'Ciudad' },
  { clave: 'emision', etiqueta: 'F. Emisión' },
  { clave: 'limite', etiqueta: 'Cita', title: 'Fecha de la cita con la que se juzgó (manual de /CitasEntrega o agendada)' },
  { clave: 'entrega', etiqueta: 'F. Entrega' },
  { clave: 'dias', etiqueta: 'Días vs cita', title: 'Días de la entrega menos la cita: 0 = el mismo día, >0 entregada después' },
  { clave: 'franja', etiqueta: 'Franja', title: 'Franja horaria de la cita con que se midió (cita manual)' },
  { clave: 'hora', etiqueta: 'H. llegada', title: 'Hora de llegada según el TMS, ya ajustada (−1 h de registro de entrega)' },
  { clave: 'veredicto', etiqueta: 'Cumplió cita', title: 'Cumplió: a más tardar el día de la cita y dentro de su franja. Entregar ANTES de la cita cuenta como cumplida' },
  { clave: 'estado', etiqueta: 'Estado' },
];

// (2026-12-21) Filas por página del modal de detalle de las cards de
// Operación: render por lotes (la sección ya viene completa del fetch).
const POR_PAGINA_PEND = 50;

// Clave de orden de una fila (los ISO 'YYYY-MM-DD' ordenan bien como string).
const valorOrdenPend = (p: FilaPendiente, campo: string): string | number => {
  switch (campo) {
    case 'guia': return p.guia;
    case 'destinatario': return (p.destinatario || '').toLowerCase();
    case 'ciudad': return (p.ciudad_destino || '').toLowerCase();
    case 'emision': return p.fecha_emision || '';
    case 'limite': return p.fecha_cita_usada || p.fecha_promesa || '';
    case 'dias': return p.dias_vs_limite ?? -1e9; // sin límite evaluable al final en desc
    case 'entrega': return p.fecha_entrega || '';
    case 'franja': return p.franja_cita || '';
    case 'hora': return p.hora_llegada || '';
    case 'veredicto': return p.amparada_novedad || p.veredicto_cita === 'cumplio' || !p.veredicto_cita ? 0 : p.veredicto_cita === 'no_franja' ? 1 : 2; // cumple (o amparada) primero
    default: return (p.estado || '').toLowerCase();
  }
};

type UsoVehiculosResponse = {
  success: boolean;
  data?: { cliente: string; filas: FilaUso[] };
  error?: string;
};

// % de uso por vehículo (media milla): una fila por consecutivo_vehiculo.
// uso_pct = kg_reales / tope de la categoría del tipo solicitado × 100
// (puede superar 100: viajaron más kg de los que el tipo solicitado admite).
type FilaUso = {
  consecutivo_vehiculo: string | number;
  fecha: string | null;
  tipo_solicitado: string; // CARRY…TRACTOMULA | 'SIN TIPO'
  kg_reales: number;
  destino: string;
  categoria_real: string; // la que corresponde por kg reales
  uso_pct: number | null; // null para SIN TIPO (sin tope conocido)
  costo_vehiculo: number; // Total Solicitado (flete+desvío+puntos+cargue)
  costo_teorico: number; // costo_teorico_vehiculo
  sobrecosto: number; // diferencia_flete (>0 sobrecosto, <0 ahorro)
  // Pedidos del vehículo (lo del "+" de PedidosCompletados): TODOS los docs
  // del consecutivo (incluye clientes de otras empresas en el mismo carro).
  pedidos?: PedidoUso[];
};

type PedidoUso = {
  pedido: string;           // consecutivo_integrapp
  pedido_vulcano: string;   // numero_pedido (el n° del Excel Vulcano)
  destinatario: string;     // ubicacion_descargue
  destino_real: string;
  cliente: string;
  entrega: string;          // planilla_siscore (guías, puede traer varias por coma)
  kilos: number;
};

// Tope de kg por tipo (espejo de TOPES_TIPO_VEH del backend). TRACTOMULA:
// 34.000 kg de referencia (máxima capacidad legal).
const TOPES_USO: Record<string, number> = {
  CARRY: 1000, NHR: 2300, TURBO: 4500, NIES: 6100,
  SENCILLO: 9000, PATINETA: 17000, TRACTOMULA: 34000,
};

// Color del % de uso: rojo < 80 (subutilizado), verde ≥ 80.
// (2026-11-05) Semántica del sistema de diseño Integra (#DC2626/#16A34A).
const colorUso = (uso: number | null): string => {
  if (uso == null) return '#9CA3AF';
  if (uso < 80) return '#DC2626';
  return '#16A34A';
};

// Mismo azul de la etapa media milla en Costo de Operación.
const COLOR_CAJAS = '#606060';

const MESES = [
  { valor: 1, nombre: 'Enero' }, { valor: 2, nombre: 'Febrero' },
  { valor: 3, nombre: 'Marzo' }, { valor: 4, nombre: 'Abril' },
  { valor: 5, nombre: 'Mayo' }, { valor: 6, nombre: 'Junio' },
  { valor: 7, nombre: 'Julio' }, { valor: 8, nombre: 'Agosto' },
  { valor: 9, nombre: 'Septiembre' }, { valor: 10, nombre: 'Octubre' },
  { valor: 11, nombre: 'Noviembre' }, { valor: 12, nombre: 'Diciembre' },
];

/**
 * Dashboard de indicadores de UN cliente (registro: ../clientes.ts).
 * Por ahora: gráfico "Cantidad de cajas" (media milla) con toggle Mensual/Diario.
 *
 * `modoExterno` (2026-10-29): portal «Mis Indicadores» para clientes externos
 * (perfil CLIENTE). Reduce el dashboard a «🎯 On Time por período» + «🚚 Informe
 * de guías TMS»: sin cajas, sin uso de vehículos, sin «⬆ Cargar Citas». El
 * fetch de guías viaja con ?usuario= para que el backend valide la asignación.
 */
const DashboardCliente: React.FC<{ clienteId: string; modoExterno?: boolean }> = ({ clienteId, modoExterno = false }) => {
  // (2026-10-29) Transición del OT al cambiar de vista (Mensual↔Diario, zoom de
  // mes): el wrapper del gráfico se re-monta con key → fade + slide corto del
  // contenedor (ejes y etiquetas no "saltan") mientras las barras crecen con el
  // easing de recharts. prefers-reduced-motion: sin animación.
  const REDUCE_MOTION = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const ANIM_BARRAS = { isAnimationActive: !REDUCE_MOTION, animationDuration: 650, animationEasing: 'ease-out' as const };

  const router = useRouter();
  const menuRef = useRef<HTMLDivElement>(null);

  // (2026-11-19) Telemetría de uso: beacon al backend (nunca bloquea la UI).
  // El ref evita el doble pageview de StrictMode en dev.
  const pageviewEnviado = useRef(false);
  const track = (evento: Parameters<typeof registrarEvento>[0], detalle: Parameters<typeof registrarEvento>[1] = {}) =>
    registrarEvento(evento, detalle, { clienteId, modoExterno });

  const cliente = obtenerCliente(clienteId);
  // Portal de regreso: externos vuelven a «Mis Indicadores», internos al panel.
  const rutaPanel = modoExterno ? '/indicadores/mis-clientes' : '/indicadores/clientes';

  const [menuAbierto, setMenuAbierto] = useState(false);
  const [datosUsuario, setDatosUsuario] = useState<{ usuario: string; perfil?: string; regional?: string } | null>(null);
  // (2026-11-30) Perfil ADICIONAL VISUALIZADOR (checkbox por-USUARIO en
  // GestionUsuarios): misma visibilidad del Monitor que VISUALIZADOR principal.
  const [esVisualizadorAdicional, setEsVisualizadorAdicional] = useState(false);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [serieMensual, setSerieMensual] = useState<SerieCajas[]>([]);
  const [serieDiaria, setSerieDiaria] = useState<SerieCajas[]>([]);

  // Informe de guías TMS (colapsable bajo el gráfico de cajas).
  const [informeAbierto, setInformeAbierto] = useState(false);
  const [filasGuias, setFilasGuias] = useState<FilaGuia[]>([]);
  const [resumenGuias, setResumenGuias] = useState<ResumenGuias | null>(null);
  const [cargandoGuias, setCargandoGuias] = useState(false);
  const [exportandoOT, setExportandoOT] = useState(false);
  const [errorGuias, setErrorGuias] = useState<string | null>(null);
  const [advertenciaGuias, setAdvertenciaGuias] = useState<string | null>(null);
  // Series OT del BACKEND (agregación en el servidor; antes se agrupaban en el
  // navegador con TODAS las filas del período).
  const [serieOTMensual, setSerieOTMensual] = useState<BucketOT[]>([]);
  const [serieOTDiaria, setSerieOTDiaria] = useState<BucketOT[]>([]);
  // (2026-12-18) Serie gemela del OT por FECHA DE PROMESA (la fecha contra la
  // que se juzgó cada guía: cita o promesa) — segundo gráfico del portal.
  const [serieOTMensualPromesa, setSerieOTMensualPromesa] = useState<BucketOT[]>([]);
  const [serieOTDiariaPromesa, setSerieOTDiariaPromesa] = useState<BucketOT[]>([]);
  // (2026-12-18) Serie del OT ÁCIDO (antes del ajuste de la cita) — toggle
  // «OT ajustado / OT ácido» del On Time vs meta.
  const [serieOTMensualAcida, setSerieOTMensualAcida] = useState<BucketOT[]>([]);
  const [serieOTDiariaAcida, setSerieOTDiariaAcida] = useState<BucketOT[]>([]);
  // (2026-10-30) OT por ciudad destino / destinatario (barras horizontales
  // del portal de clientes) — llegan en el mismo fetch de /guias.
  const [otPorCiudad, setOtPorCiudad] = useState<OTPorCampo[]>([]);
  const [otPorDestinatario, setOtPorDestinatario] = useState<OTPorCampo[]>([]);
  // (2026-12-18) Gemelos ácidos (toggle global «OT ajustado/ácido»).
  const [otPorCiudadAcida, setOtPorCiudadAcida] = useState<OTPorCampo[]>([]);
  const [otPorDestinatarioAcida, setOtPorDestinatarioAcida] = useState<OTPorCampo[]>([]);
  // Fila expandida de la lista móvil de OT-por-campo (`<idCampo>|<clave>`).
  const [filaCampoAbierta, setFilaCampoAbierta] = useState<string | null>(null);
  const esMovil = useEsMovil();

  // (2026-10-30) Pestañas del portal de clientes: «Gerenciales» (todos los
  // gráficos), «Operación» (cards de atención del período) y «Trazabilidad»
  // (consulta de guía en Siscore por SOAP — el mismo servicio del bot de
  // WhatsApp; nació como «Operación» y se movió aquí 2026-10-31).
  // (2026-11-10) La pestaña activa vive en la URL (`?pestana=`): recargar o
  // compartir el link devuelve a la MISMA pestaña. El componente monta con
  // ssr:false → window siempre está disponible en el inicializador.
  const [pestanaPortal, setPestanaPortal] = useState<'gerenciales' | 'operacion' | 'trazabilidad'>(() => {
    const p = new URLSearchParams(window.location.search).get('pestana');
    return p === 'operacion' || p === 'trazabilidad' ? p : 'gerenciales';
  });
  // Cambia la pestaña y refleja SIEMPRE el slug en la URL (replaceState: sin
  // ensuciar el historial — atrás no cicla pestañas).
  const cambiarPestana = (p: 'gerenciales' | 'operacion' | 'trazabilidad') => {
    setPestanaPortal(p);
    track('pestana', { pestana: p });
    const url = new URL(window.location.href);
    url.searchParams.set('pestana', p);
    window.history.replaceState(null, '', url);
  };
  const [inputGuiaOp, setInputGuiaOp] = useState('');
  const [tlHayMas, setTlHayMas] = useState(false);
  const tlRef = useRef<HTMLDivElement | null>(null);
  const [consultandoGuiaOp, setConsultandoGuiaOp] = useState(false);
  const [errorGuiaOp, setErrorGuiaOp] = useState<string | null>(null);
  const [resultadoGuiaOp, setResultadoGuiaOp] = useState<any>(null);
  // (2026-11-25) Movimiento de la trayectoria con el detalle EXPANDIDO (clic
  // sobre un título truncado con «…»): índice del movimiento o null. Se resetea
  // con cada consulta de guía.
  const [movAbierto, setMovAbierto] = useState<number | null>(null);
  const alternarMov = (i: number) => setMovAbierto((v) => (v === i ? null : i));

  // Timeline de la trayectoria: SIEMPRE horizontal. Arranca posicionada en
  // el estado MÁS RECIENTE (final del recorrido; los movimientos vienen en
  // orden cronológico) y muestra la pista «Desliza…» solo cuando hay más
  // pasos que ancho visible (re-evaluado al cambiar de resultado o de tamaño).
  useEffect(() => {
    const el = tlRef.current;
    if (!el) return;
    el.scrollLeft = el.scrollWidth;
    setTlHayMas(el.scrollWidth - el.clientWidth > 8);
  }, [resultadoGuiaOp, esMovil]);

  const consultarGuiaSiscore = async (guiaDirecta?: string) => {
    const g = (guiaDirecta ?? inputGuiaOp).trim();
    if (!g || consultandoGuiaOp) return;
    track('consulta_guia', { guia: g });
    setConsultandoGuiaOp(true);
    setErrorGuiaOp(null);
    setResultadoGuiaOp(null);
    setMovAbierto(null);
    try {
      const params = new URLSearchParams({ guia: g });
      if (modoExterno) {
        const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2];
        if (u) params.set('usuario', u);
      }
      const res = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/consulta-guia?${params.toString()}`);
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.detail || 'No se pudo consultar la guía en este momento');
      setResultadoGuiaOp(j.data);
      // (2026-11-10, tarde) La consulta puede haber DETECTADO una guía
      // anulada (el WS en vivo la persiste y mueve de segmento) — las tablas
      // de la pestaña Operación quedan VIEJAS en memoria: se invalidan para
      // que se re-consulten al volver a esa pestaña (efecto lazy).
      setFirmaPendCargados(null);
    } catch (err) {
      setErrorGuiaOp(err instanceof Error ? err.message : 'No se pudo consultar la guía en este momento');
    } finally {
      setConsultandoGuiaOp(false);
    }
  };

  // (2026-11-10) Guía clicable (portal): abre la pestaña Trazabilidad en una
  // PESTAÑA NUEVA del navegador con esa guía ya consultada — se usa en el
  // detalle del día (modal del zoom de OT) y en las tablas de pendientes.
  const abrirTrazabilidad = (guia: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set('pestana', 'trazabilidad');
    url.searchParams.set('guia', guia);
    window.open(url.toString(), '_blank', 'noopener');
  };
  const celdaGuiaTraza = (guia: string) =>
    modoExterno ? (
      <button
        type="button"
        className="DC-guiaLinkTraza"
        onClick={() => abrirTrazabilidad(guia)}
        title="Ver la trazabilidad de esta guía (se abre en una pestaña nueva)"
      >
        {guia}
      </button>
    ) : (
      <>{guia}</>
    );

  // (2026-11-10) ?guia= en la URL (links de las tablas del portal): al entrar
  // a Trazabilidad con el parámetro, consulta esa guía de una vez y limpia el
  // parámetro (navegar de vuelta a la pestaña NO re-consulta).
  useEffect(() => {
    if (!modoExterno || pestanaPortal !== 'trazabilidad') return;
    const g = new URLSearchParams(window.location.search).get('guia')?.trim();
    if (!g) return;
    setInputGuiaOp(g);
    consultarGuiaSiscore(g);
    const url = new URL(window.location.href);
    url.searchParams.delete('guia');
    window.history.replaceState(null, '', url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pestanaPortal, modoExterno]);

  // (2026-11-10) Pestaña Operación: guías EN CURSO / NO APLICA con sus días
  // vs la CITA o la PROMESA (endpoint /pendientes). Respeta los MISMOS
  // filtros aplicados del dashboard (año/mes, grupo, destinatario y tipo de
  // servicio — el portal externo arranca con CARGA por defecto).
  // ⚠️ CARGA PEREZOSA: las cards solo muestran contadores (del resumen de
  // /guias, que ya viaja); el fetch de /pendientes SOLO se dispara al ABRIR
  // una card (clic) y al cambiar los filtros con la tabla abierta — nada de
  // tablas cargadas con la página.
  const [pendientesOp, setPendientesOp] = useState<Record<SeccionPend, FilaPendiente[]> | null>(null);
  const [cargandoPendientes, setCargandoPendientes] = useState(false);
  const [errorPendientes, setErrorPendientes] = useState<string | null>(null);
  // Tabla abierta (una a la vez) y firma de los filtros con que se cargaron
  // los datos — para detectar datos viejos al cambiar filtros.
  const [tablaPendAbierta, setTablaPendAbierta] = useState<SeccionPend | null>(null);
  const [firmaPendCargados, setFirmaPendCargados] = useState<string | null>(null);

  const obtenerPendientes = async () => {
    if (cargandoPendientes) return;
    setCargandoPendientes(true);
    setErrorPendientes(null);
    try {
      // Mismos filtros que construirParamsGuias (sin sin_filas ni dia).
      const params = new URLSearchParams();
      filtrosAplicados.anios.forEach(a => params.append('anio', String(a)));
      filtrosAplicados.meses.forEach(m => params.append('mes', String(m)));
      if (grupoAplicado) params.set('grupo', grupoAplicado);
      destAplicado.forEach(d => params.append('destinatario', d));
      tipoServAplicado.forEach(t => params.append('tipo_servicio', t));
      if (modoExterno) {
        const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2];
        if (u) params.set('usuario', u);
      }
      const res = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/pendientes?${params.toString()}`);
      const j: PendientesResponse = await res.json().catch(() => null);
      if (!res.ok || !j?.success || !j.data) throw new Error(j?.detail || 'No se pudieron cargar las guías en curso');
      setPendientesOp({
        vencidas: j.data.vencidas || [],
        pendientes: j.data.pendientes || [],
        no_aplica: j.data.no_aplica || [],
        devoluciones: j.data.devoluciones || [],
        citas: j.data.citas || [],
      });
      setFirmaPendCargados(firmaFiltrosGuias());
    } catch (err) {
      setErrorPendientes(err instanceof Error ? err.message : 'No se pudieron cargar las guías en curso');
    } finally {
      setCargandoPendientes(false);
    }
  };

  // Celda de días vs el límite: >0 retraso (rojo), <0 en plazo (verde), 0 vence hoy.
  const celdaDiasLimite = (p: FilaPendiente, vencida: boolean) => {
    if (p.dias_vs_limite == null) return <span title="Sin cita ni promesa evaluable">—</span>;
    const d = p.dias_vs_limite;
    if (vencida || d > 0) return <span className="DC-pendDias DC-pendDiasVenc" title="Días de retraso vs la cita o la fecha promesa">{d}d</span>;
    if (d === 0) return <span className="DC-pendDias DC-pendDiasHoy" title="Su cita o promesa vence hoy">vence hoy</span>;
    return <span className="DC-pendDias DC-pendDiasOk" title="Días que faltan para su cita o promesa">en {-d}d</span>;
  };

  // (2026-11-10, tarde) UX de las tablas de pendientes: orden por columna
  // (asc → desc → orden del backend: clic cicla; 3º clic vuelve al de
  // origen) y buscador por guía/destinatario/ciudad. Estado POR TABLA.
  const [ordenPend, setOrdenPend] = useState<Record<SeccionPend, { campo: string; asc: boolean } | null>>({ vencidas: null, pendientes: null, no_aplica: null, devoluciones: null, citas: null });
  const [filtroPend, setFiltroPend] = useState<Record<SeccionPend, string>>({ vencidas: '', pendientes: '', no_aplica: '', devoluciones: '', citas: '' });
  // (2026-12-21) Página del modal de cada sección: el detalle vive en un modal
  // a pantalla completa con PAGINACIÓN client-side (evita renderizar miles de
  // filas de golpe — el fetch ya trae la sección completa y cacheada).
  const [paginaPend, setPaginaPend] = useState<Record<SeccionPend, number>>({ vencidas: 1, pendientes: 1, no_aplica: 1, devoluciones: 1, citas: 1 });

  const alternarOrdenPend = (seccion: SeccionPend, campo: string) =>
    setOrdenPend(prev => {
      const actual = prev[seccion];
      if (actual?.campo === campo) {
        // asc → desc → sin orden (el del backend)
        return { ...prev, [seccion]: actual.asc ? { campo, asc: false } : null };
      }
      return { ...prev, [seccion]: { campo, asc: true } };
    });

  // (2026-12-21) Clic en una card de la pestaña Operación: abre/cierra SU
  // detalle en un MODAL a pantalla completa (una a la vez). El fetch lo
  // dispara el efecto de abajo si no hay datos (o quedaron viejos por cambio
  // de filtros). Telemetría: SOLO al abrir (fuera del updater — StrictMode
  // doble-invoca los updaters en dev).
  const alternarTablaPend = (seccion: SeccionPend) => {
    if (tablaPendAbierta !== seccion) track('pendientes', { seccion });
    setTablaPendAbierta(prev => (prev === seccion ? null : seccion));
    setPaginaPend(prev => ({ ...prev, [seccion]: 1 }));
  };
  // Celda de la fecha límite (la CITA usada si hay; si no, la promesa).
  const celdaLimite = (p: FilaPendiente) => {
    const limite = p.fecha_cita_usada || p.fecha_promesa;
    if (!limite) return <span title="Sin cita ni promesa evaluable">—</span>;
    return (
      <span title={p.origen_limite === 'CITA' ? 'Cita de entrega (la manual de /CitasEntrega o la agendada)' : 'Fecha promesa (emisión + días del destino)'}>
        {formatearFecha(limite).replaceAll('-', '/')}
        {p.origen_limite === 'CITA' && <span className="DC-guiaOrigPromesa DC-guiaOrigPromesaCita"> cita</span>}
      </span>
    );
  };

  // (2026-12-21) Chip del veredicto de cumplimiento de la cita (sección
  // 'citas' de la pestaña Operación). El veredicto lo calcula el BACKEND
  // (mismos flags del % de la card) — aquí solo se pinta.
  // (2026-12-30) Las guías AMPARADAS por novedad (justificada o TMS que
  // auto-cumple) muestran chip propio: cuentan como cumplidas aunque la
  // entrega haya caído fuera del día/franja — el title revela el veredicto crudo.
  const celdaVeredictoCita = (p: FilaPendiente) => {
    const degradada = p.degradada ? ' · Sin franja u hora de llegada conocidas: juzgada solo por día' : '';
    if (p.amparada_novedad) {
      const crudo = p.veredicto_cita === 'no_dia'
        ? 'La entrega fue DESPUÉS del día de la cita'
        : p.veredicto_cita === 'no_franja'
          ? 'La entrega fue el día de la cita pero tras el cierre de su franja'
          : 'La entrega cumplió el día y la franja de la cita';
      return <span className="DC-chipCita DC-chipCitaAmparada" title={`${crudo}, pero la guía tiene novedad justificada — cuenta como cumplida (mismo criterio del segmento «Cumplido con novedad» del OT).${degradada}`}>💬 Cumple con novedad</span>;
    }
    if (p.veredicto_cita === 'no_dia')
      return <span className="DC-chipCita DC-chipCitaNoDia" title={`Entregada DESPUÉS del día de la cita.${degradada}`}>No cumplió (día)</span>;
    if (p.veredicto_cita === 'no_franja')
      return <span className="DC-chipCita DC-chipCitaNoFranja" title={`Entregada el día de la cita pero después del cierre de su franja (hora de llegada ya ajustada −1 h).${degradada}`}>No cumplió (franja)</span>;
    return <span className="DC-chipCita DC-chipCitaOk" title={`Entregada a más tardar el día de la cita y dentro de su franja (entregar antes de la cita también cumple).${degradada}`}>Cumplió</span>;
  };

  // Paginación de la tabla (la 1ª página viaja en /guias; el resto en /filas).
  const [paginacionGuias, setPaginacionGuias] = useState<PaginacionGuias | null>(null);
  const [cargandoMasGuias, setCargandoMasGuias] = useState(false);
  // Trazabilidad: búsqueda por guía/planilla/destinatario (va al backend como
  // ?q= en /guias/filas y reemplaza el filtro de fechas SOLO en la tabla).
  const [inputTraza, setInputTraza] = useState('');
  const [trazaActiva, setTrazaActiva] = useState<string | null>(null);

  // Carga del Excel de citas (plan B del OT): solo ADMIN/ANALISTA/COORDINADOR/CONTROL.
  const puedeCargarCitas = !modoExterno && PERFILES_CARGA_CITAS.includes((datosUsuario?.perfil || '').toUpperCase());
  const [cargandoCitas, setCargandoCitas] = useState(false);

  const handleCargarCitas = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const archivo = e.target.files?.[0];
    if (!archivo) return;
    if (!window.confirm(
      'Se cargarán las fechas de cita del Excel (GUIA + FECHA_CITA) a la colección citas_kabi.\n\n' +
      'Si una guía ya tiene cita cargada, se REEMPLAZA por la del Excel.\n\n¿Continuar?'
    )) {
      if (e.target) e.target.value = '';
      return;
    }
    setCargandoCitas(true);
    try {
      const params = new URLSearchParams({ perfil: datosUsuario?.perfil || '' });
      const fd = new FormData();
      fd.append('archivo', archivo);
      const response = await fetch(
        `${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/citas?${params.toString()}`,
        { method: 'POST', body: fd },
      );
      const data = await response.json();
      if (!response.ok || !data.success) {
        throw new Error(data.detail || 'Error al cargar las citas.');
      }
      const { cargadas, invalidas, errores } = data.data;
      let msg = `✅ ${cargadas} citas cargadas.`;
      if (invalidas > 0) {
        msg += `\n⚠ ${invalidas} filas con fecha inválida fueron ignoradas`;
        if (errores?.length) msg += `:\n${errores.join('\n')}`;
      }
      alert(msg);
      // Recalcular el informe con las citas nuevas.
      obtenerInformeGuias();
    } catch (err) {
      alert(`❌ ${err instanceof Error ? err.message : 'Error al cargar las citas.'}`);
    } finally {
      setCargandoCitas(false);
      if (e.target) e.target.value = '';
    }
  };

  // Vista del gráfico de cajas: mensual (default) o diaria.
  const [vistaCajas, setVistaCajas] = useState<'mensual' | 'diaria'>('mensual');

  // Uso de vehículos solicitados (drill-down tipo → período → destino).
  const [filasUso, setFilasUso] = useState<FilaUso[]>([]);
  const [cargandoUso, setCargandoUso] = useState(false);
  const [errorUso, setErrorUso] = useState<string | null>(null);
  const [vistaUso, setVistaUso] = useState<'mensual' | 'diaria'>('mensual');
  const [drillUso, setDrillUso] = useState<{ tipo: string | null; periodo: string | null; destino: string | null }>({ tipo: null, periodo: null, destino: null });
  // Filas del detalle con sus pedidos desplegados (el "+" de cada vehículo).
  const [usoAbiertos, setUsoAbiertos] = useState<Set<string>>(new Set());
  const alternarUsoAbierto = (cv: string) => {
    setUsoAbiertos(prev => {
      const nuevo = new Set(prev);
      if (nuevo.has(cv)) nuevo.delete(cv); else nuevo.add(cv);
      return nuevo;
    });
  };
  // Trazabilidad del uso: buscar por pedido Vulcano (numero_pedido) → el
  // backend busca en TODO el histórico (ignora año/mes) y trae el vehículo.
  const [inputUsoTraza, setInputUsoTraza] = useState('');
  const [trazaUsoActiva, setTrazaUsoActiva] = useState<string | null>(null);
  const aplicarTrazaUso = () => {
    const v = inputUsoTraza.trim();
    setTrazaUsoActiva(v || null);
  };
  const limpiarTrazaUso = () => {
    setInputUsoTraza('');
    setTrazaUsoActiva(null);
  };

  // Nivel 1 arcade: el trazo se dibuja solo SOLO en la carga inicial de la
  // página (en cada "Filtrar" ya no sorprende, solo demora).
  const [primeraCarga, setPrimeraCarga] = useState(true);

  // Filtros en pantalla (no disparan fetch hasta "Filtrar")
  const [aniosDisponibles, setAniosDisponibles] = useState<number[]>([]);
  // (2026-12-30) El portal externo resuelve el año DEFAULT antes del primer
  // fetch de /guias (el 1-enero debe abrir con el último año CON datos, no un
  // dashboard vacío en el año nuevo). El interno no se gatea.
  const [aniosResueltos, setAniosResueltos] = useState(!modoExterno);
  const [aniosSeleccionados, setAniosSeleccionados] = useState<number[]>([new Date().getFullYear()]);
  const [mesesSeleccionados, setMesesSeleccionados] = useState<number[]>([]);
  const [dropdownAnioAbierto, setDropdownAnioAbierto] = useState(false);
  const [dropdownMesAbierto, setDropdownMesAbierto] = useState(false);
  // Sub-grupo del informe de guías (p. ej. Fresenius Kabi vs FK Servicio
  // Técnico): etiquetas que llegan del backend en /guias (grupos); SOLO viaja
  // en las consultas de guías (cajas/uso son por NIT en Mongo, no aplica).
  const [gruposCliente, setGruposCliente] = useState<string[]>([]);
  const [grupoSeleccionado, setGrupoSeleccionado] = useState<string | null>(null);
  const [grupoAplicado, setGrupoAplicado] = useState<string | null>(null);
  const [dropdownGrupoAbierto, setDropdownGrupoAbierto] = useState(false);
  // Mostrar/ocultar la barra de filtros (SOLO móvil, CSS la controla): en
  // pantallas chicas arranca OCULTA para dar paso a los gráficos; el botón
  // «Filtros» la despliega. En escritorio el botón no existe y siempre se ve.
  const [filtrosAbiertos, setFiltrosAbiertos] = useState(
    () => (typeof window === 'undefined' ? true : window.innerWidth > 768)
  );

  // Zoom de día del OT (2026-10-30): 'YYYY-MM-DD' del día drill-down en la
  // vista diaria. Desde la v5 NO es solo visual: con `dia` el backend
  // recalcula todo el payload para ese día (ver obtenerInformeGuias).
  // (2026-12-19) `diaCampoOT` = en cuál de los DOS gráficos gemelos se originó
  // el zoom: 'emision' (· Fecha despacho → param `dia`, guías EMITIDAS ese
  // día) o 'promesa' (· Fecha promesa → param `dia_promesa`, guías JUZGADAS
  // ese día). El día es UNO y compartido: ambos gráficos lo reflejan (badge
  // «Día»), pero el zoom horizontal con modal lo muestra el gráfico
  // originario — el otro renderiza su vista normal SOBRE la población ya
  // filtrada.
  const [diaOT, setDiaOT] = useState<string | null>(null);
  const [diaCampoOT, setDiaCampoOT] = useState<'emision' | 'promesa'>('emision');

  // (2026-10-30) Filtro «Cliente final» (destinatario del TMS): autocomplete
  // desde la 5ª letra + multi-selección; se aplica con «Filtrar».
  const [destDropdownAbierto, setDestDropdownAbierto] = useState(false);
  const [busquedaDest, setBusquedaDest] = useState('');
  const [opcionesDest, setOpcionesDest] = useState<string[]>([]);
  const [cargandoDest, setCargandoDest] = useState(false);
  const [destSel, setDestSel] = useState<string[]>([]);       // borrador
  const [destAplicado, setDestAplicado] = useState<string[]>([]); // los que viajan

  // (2026-11-03) Filtro «Tipo servicio» (fórmula BB del Excel OT): 5 opciones
  // fijas, multi-selección; se aplica con «Filtrar» (a la derecha de Cliente
  // final). SOLO viaja en las consultas de guías (como el sub-grupo y el
  // cliente final — cajas/uso son por NIT en Mongo, no aplica).
  const [tipoServDropdownAbierto, setTipoServDropdownAbierto] = useState(false);
  // (2026-11-05) El portal externo de Kabi arranca con «CARGA» aplicado por
  // defecto (pedido del usuario): mismo efecto que si lo marcaran y dieran
  // «Filtrar» — viaja en el fetch inicial, dropdown marcado y miga removible.
  const [tipoServSel, setTipoServSel] = useState<string[]>(
    modoExterno && clienteId === 'fresenius-kabi' ? ['CARGA'] : []
  );                                                                  // borrador
  const [tipoServAplicado, setTipoServAplicado] = useState<string[]>(
    modoExterno && clienteId === 'fresenius-kabi' ? ['CARGA'] : []
  );                                                            // los que viajan

  // Filtros aplicados (los que realmente se consultan)
  const [filtrosAplicados, setFiltrosAplicados] = useState({
    anios: [new Date().getFullYear()] as number[],
    meses: [] as number[],
  });

  useEffect(() => {
    const usuarioMatch = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/);
    const perfilMatch = document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/);
    const regionalMatch = document.cookie.match(/(^| )regionalPedidosCookie=([^;]+)/);
    if (usuarioMatch) {
      setDatosUsuario({ usuario: usuarioMatch[2], perfil: perfilMatch?.[2], regional: regionalMatch?.[2] });
      // (2026-11-30) Adicional VISUALIZADOR (por-USUARIO): misma visibilidad
      // de Monitor que el VISUALIZADOR principal.
      try {
        const info = document.cookie.match(/(^| )usuarioInfoPedidosCookie=([^;]+)/)?.[2];
        const parseado = info ? (JSON.parse(decodeURIComponent(info)) as { perfiles_adicionales?: string[] }) : null;
        setEsVisualizadorAdicional(
          (parseado?.perfiles_adicionales || []).map(p => p.toUpperCase()).includes('VISUALIZADOR'),
        );
      } catch { /* sin info */ }
    }
    // (2026-11-19) Telemetría: pageview al montar con la pestaña inicial
    // (incluye la de ?pestana= en la URL). El ref neutraliza StrictMode dev.
    if (!pageviewEnviado.current) {
      pageviewEnviado.current = true;
      track('pageview', { pestana: pestanaPortal });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cerrar menús al click fuera
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuAbierto(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  // Params de consulta compartidos por /cajas y /guias (mismos filtros aplicados).
  const construirParams = () => {
    const params = new URLSearchParams();
    filtrosAplicados.anios.forEach(a => params.append('anio', String(a)));
    filtrosAplicados.meses.forEach(m => params.append('mes', String(m)));
    return params;
  };

  // Params base del informe de guías: SOLO los del período (la trazabilidad
  // viaja aparte en /guias/filas) + el sub-grupo si hay uno aplicado. En
  // modoExterno va además ?usuario= (la cookie se lee directo: el estado
  // datosUsuario puede no estar resuelto en el fetch de la carga inicial).
  const construirParamsGuias = () => {
    const params = construirParams();
    if (grupoAplicado) params.set('grupo', grupoAplicado);
    destAplicado.forEach(d => params.append('destinatario', d));
    tipoServAplicado.forEach(t => params.append('tipo_servicio', t));
    if (modoExterno) {
      const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2];
      if (u) params.set('usuario', u);
      // (2026-11-05) El portal externo no renderiza la tabla del informe
      // (sus exports consultan /guias/filas aparte): sin la 1ª página de
      // filas el payload baja ~148KB.
      params.set('sin_filas', '1');
    }
    return params;
  };

  // (2026-11-10, tarde) Firma de los filtros aplicados: identifica los datos
  // de /pendientes cargados (para no servir tabla vieja tras un «Filtrar»).
  const firmaFiltrosGuias = () =>
    [filtrosAplicados.anios.join(','), filtrosAplicados.meses.join(','), grupoAplicado ?? '',
     [...destAplicado].sort().join(','), [...tipoServAplicado].sort().join(',')].join('|');

  // Pendientes de la pestaña Operación — CARGA PEREZOSA: el fetch SOLO corre
  // con una tabla abierta (clic en la card) y sin datos frescos para los
  // filtros vigentes. Vive acá (después de las defs de los filtros) para
  // poder listarlos como dependencias.
  useEffect(() => {
    if (modoExterno && pestanaPortal === 'operacion' && tablaPendAbierta
        && (!pendientesOp || firmaPendCargados !== firmaFiltrosGuias() || errorPendientes)) {
      obtenerPendientes();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modoExterno, pestanaPortal, tablaPendAbierta, filtrosAplicados, grupoAplicado, destAplicado, tipoServAplicado]);

  // (2026-12-21) El modal del detalle de las cards de Operación se cierra con
  // Escape (además del ✕ y el clic en el fondo), como los demás modales.
  useEffect(() => {
    if (!tablaPendAbierta) return;
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') setTablaPendAbierta(null); };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [tablaPendAbierta]);

  // (2026-11-10, tarde) Excel de una sección de pendientes: TODAS las guías
  // de esa sección con los filtros del dashboard aplicados (el buscador de la
  // tabla NO filtra el export — es solo ayuda visual). SheetJS dinámico.
  const exportarPendientesExcel = async (seccion: SeccionPend) => {
    const filas = pendientesOp?.[seccion] ?? [];
    if (!filas.length) return;
    track('export_excel', { origen: 'pendientes', seccion });
    // (2026-12-21) La sección «citas» lleva la entrega con su franja, hora de
    // llegada y el veredicto del cumplimiento (el mismo % de la card).
    const datos = seccion === 'citas'
      ? filas.map(p => ({
          'Guía': p.guia,
          'Cliente': p.nombre_cliente || '',
          'Tipo Servicio': p.tipo_servicio || '',
          'F. Emisión': formatearFechaExcel(p.fecha_emision),
          'Destinatario': p.destinatario || '',
          'Ciudad': p.ciudad_destino || '',
          'Cita usada': formatearFechaExcel(p.fecha_cita_usada),
          'F. Entrega': formatearFechaExcel(p.fecha_entrega ?? null),
          'Días vs cita': p.dias_vs_cita ?? '',
          'Franja': p.franja_cita || '',
          'H. llegada': p.hora_llegada || '',
          'Cumplió cita': p.amparada_novedad
            ? 'SÍ (con novedad)'
            : p.veredicto_cita === 'cumplio' ? 'SÍ' : p.veredicto_cita === 'no_franja' ? 'NO (fuera de franja)' : 'NO (día)',
          'Estado': p.estado || '',
        }))
      : filas.map(p => ({
          'Guía': p.guia,
          'Cliente': p.nombre_cliente || '',
          'Tipo Servicio': p.tipo_servicio || '',
          'F. Emisión': formatearFechaExcel(p.fecha_emision),
          'Destinatario': p.destinatario || '',
          'Ciudad': p.ciudad_destino || '',
          'Cita usada': formatearFechaExcel(p.fecha_cita_usada),
          'F. Cita TMS': p.fecha_cita_tms || '',
          'F. Promesa': formatearFechaExcel(p.fecha_promesa),
          'Origen límite': p.origen_limite || '',
          'Días vs límite': p.dias_vs_limite ?? '',
          'Estado': p.estado || '',
        }));
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(datos);
    ws['!cols'] = [
      { wch: 13 }, { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 28 }, { wch: 20 },
      { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 }, { wch: 18 },
    ];
    const nombreSeccion = seccion === 'vencidas' ? 'vencidas'
      : seccion === 'pendientes' ? 'en-curso'
      : seccion === 'devoluciones' ? 'devoluciones-totales'
      : seccion === 'citas' ? 'cumplimiento-citas'
      : 'no-aplica';
    XLSX.utils.book_append_sheet(wb, ws, 'Guías');
    XLSX.writeFile(wb, `${nombreSeccion}_${clienteId}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  const obtenerDatos = async () => {
    setCargando(true);
    setError(null);
    try {
      const response = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/cajas?${construirParams().toString()}`);
      if (!response.ok) throw new Error('Error al obtener datos');
      const data: ApiResponse = await response.json();
      if (data.success && data.data) {
        setSerieMensual(data.data.mensual || []);
        setSerieDiaria(data.data.diario || []);
        if (data.data.anios?.length) setAniosDisponibles(data.data.anios);
        // NOTA: primeraCarga NO se apaga acá — lo hace el onAnimationEnd de la
        // Line. Un timeout era frágil: si el fetch corre 2 veces (StrictMode)
        // o tarda, cambiaba la duración a mitad del trazo y la línea saltaba.
      } else {
        throw new Error(data.error || 'Error desconocido');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar los datos');
    } finally {
      setCargando(false);
    }
  };

  // Informe del PERÍODO: resumen + series OT (backend) + 1ª página de filas.
  const obtenerInformeGuias = async () => {
    setCargandoGuias(true);
    setErrorGuias(null);
    try {
      // (2026-10-30) Zoom de día: con `dia` el backend recalcula todo el
      // payload para las guías emitidas ese día (resumen, series y OT por
      // ciudad/destinatario) — así el portal entero sigue al día del zoom.
      // (2026-12-19) El día puede ser de EMISIÓN (gráfico · Fecha despacho)
      // o de PROMESA (gemelo · Fecha promesa → `dia_promesa`, guías juzgadas
      // ese día): el parámetro depende del gráfico que originó el zoom.
      const paramsGuias = construirParamsGuias();
      if (diaOT) {
        if (diaCampoOT === 'promesa') paramsGuias.set('dia_promesa', diaOT);
        else paramsGuias.set('dia', diaOT);
      }
      const response = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/guias?${paramsGuias.toString()}`);
      if (!response.ok) throw new Error('Error al obtener el informe de guías');
      const data: InformeGuiasResponse = await response.json();
      if (data.success && data.data) {
        setGruposCliente(data.data.grupos || []);
        setFilasGuias(data.data.filas || []);
        setResumenGuias(data.data.resumen || null);
        setSerieOTMensual(data.data.serie_mensual || []);
        setSerieOTDiaria(data.data.serie_diaria || []);
        setSerieOTMensualPromesa(data.data.serie_mensual_promesa || []);
        setSerieOTDiariaPromesa(data.data.serie_diaria_promesa || []);
        setSerieOTMensualAcida(data.data.serie_mensual_acida || []);
        setSerieOTDiariaAcida(data.data.serie_diaria_acida || []);
        setOtPorCiudadAcida(data.data.ot_por_ciudad_acida || []);
        setOtPorDestinatarioAcida(data.data.ot_por_destinatario_acida || []);
        setOtPorCiudad(data.data.ot_por_ciudad || []);
        setOtPorDestinatario(data.data.ot_por_destinatario || []);
        setPaginacionGuias(data.data.paginacion || null);
        setAdvertenciaGuias(data.data.advertencia || null);
      } else {
        throw new Error(data.error || 'Error desconocido');
      }
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error al cargar el informe de guías');
    } finally {
      setCargandoGuias(false);
    }
  };

  // Fetch de /guias/filas con params arbitrarios (trazabilidad, más páginas,
  // export completo). Devuelve las filas o lanza.
  const obtenerFilasGuias = async (extra: URLSearchParams): Promise<{ filas: FilaGuia[]; paginacion: PaginacionGuias }> => {
    const params = construirParamsGuias();
    extra.forEach((v, k) => params.set(k, v));
    const response = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/guias/filas?${params.toString()}`);
    if (!response.ok) throw new Error('Error al obtener las guías');
    const data: FilasGuiasResponse = await response.json();
    if (!data.success || !data.data) throw new Error(data.error || 'Error desconocido');
    return { filas: data.data.filas || [], paginacion: data.data.paginacion };
  };

  // (2026-12-23) El año Kabi ya SUPERÓ el LIMITE_EXPORT del backend (30.000:
  // 2026 cerró en ~37,4k guías): traer TODO el alcance del filtro paginando
  // /guias/filas (30k por página) hasta agotar paginacion.total. Antes los
  // exports y los detalles traían UNA página y las guías más viejas (ene-feb)
  // se caían en silencio — el backend ordena por fecha_emision DESC, el
  // recorte se comía el inicio del año. Tope de seguridad 20 páginas.
  const obtenerFilasGuiasTodas = async (extra?: URLSearchParams): Promise<FilaGuia[]> => {
    const filas: FilaGuia[] = [];
    let pagina = 1;
    let hayMas = true;
    while (hayMas && pagina <= 20) {
      const params = new URLSearchParams(extra);
      params.set('pagina', String(pagina));
      params.set('limite', '30000');
      const { filas: lote, paginacion } = await obtenerFilasGuias(params);
      filas.push(...lote);
      hayMas = paginacion.hay_mas;
      pagina += 1;
    }
    return filas;
  };

  // «Cargar más»: página siguiente de la tabla, append al final.
  const cargarMasGuias = async () => {
    if (!paginacionGuias?.hay_mas || cargandoMasGuias) return;
    setCargandoMasGuias(true);
    try {
      const { filas, paginacion } = await obtenerFilasGuias(new URLSearchParams({
        pagina: String(paginacionGuias.pagina + 1),
        limite: String(paginacionGuias.limite),
      }));
      setFilasGuias(prev => [...prev, ...filas]);
      setPaginacionGuias(paginacion);
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error al cargar más guías');
    } finally {
      setCargandoMasGuias(false);
    }
  };

  // Trazabilidad: SOLO la tabla (ILIKE guía/planilla/destinatario en todo el
  // histórico); el gráfico OT sigue mostrando el período filtrado.
  const buscarTrazaGuias = async (q: string) => {
    setCargandoGuias(true);
    setErrorGuias(null);
    try {
      const { filas, paginacion } = await obtenerFilasGuias(new URLSearchParams({ q }));
      setFilasGuias(filas);
      setPaginacionGuias(paginacion);
      setAdvertenciaGuias(null);
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error en la trazabilidad');
    } finally {
      setCargandoGuias(false);
    }
  };

  // Uso de vehículos: una fila por consecutivo_vehiculo; el drill-down se
  // arma acá en el frontend con esas filas. Con trazabilidad activa el
  // backend ignora año/mes y trae el vehículo del pedido Vulcano buscado
  // (sus pedidos se despliegan solos y el match queda resaltado).
  const obtenerUsoVehiculos = async (traza?: string | null) => {
    setCargandoUso(true);
    setErrorUso(null);
    try {
      const params = construirParams();
      const q = traza !== undefined ? traza : trazaUsoActiva;
      if (q) params.set('q', q);
      const response = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/uso-vehiculos?${params.toString()}`);
      if (!response.ok) throw new Error('Error al obtener el uso de vehículos');
      const data: UsoVehiculosResponse = await response.json();
      if (data.success && data.data) {
        const filas = data.data.filas || [];
        setFilasUso(filas);
        if (q) {
          // Búsqueda puntual: todo desplegado para ver el pedido de una.
          setUsoAbiertos(new Set(filas.map(f => String(f.consecutivo_vehiculo))));
        } else {
          // Nuevo período de filtros → el drill-down arranca de cero.
          setDrillUso({ tipo: null, periodo: null, destino: null });
          setUsoAbiertos(new Set());
        }
      } else {
        throw new Error(data.error || 'Error desconocido');
      }
    } catch (err) {
      setErrorUso(err instanceof Error ? err.message : 'Error al cargar el uso de vehículos');
    } finally {
      setCargandoUso(false);
    }
  };

  useEffect(() => {
    if (cliente) {
      if (modoExterno) {
        // Portal externo: solo On Time + informe de guías — no se consultan
        // /cajas ni /uso-vehiculos. Los años los resuelve el effect de
        // preflight de abajo (UNA vez por cliente); acá no hay nada que
        // refrescar por filtro.
        setCargando(false);
      } else {
        obtenerDatos();
        // Con trazabilidad de uso activa, el "Filtrar" no la pisa (igual que
        // el informe de guías): la búsqueda viaja sola.
        if (!trazaUsoActiva) obtenerUsoVehiculos();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrosAplicados, clienteId]);

  // (2026-12-30) Preflight de AÑOS del portal externo — corre UNA vez por
  // cliente, ANTES del primer fetch de /guias (que queda gateado por
  // `aniosResueltos`): se consultan los años CON guías (endpoint liviano
  // /anios) y el default es el año actual SOLO si ya tiene guías; si no, el
  // ÚLTIMO año con datos (el 1-enero el dashboard abre con el año anterior,
  // no vacío). El dropdown además ofrece TODO el histórico (antes solo
  // [año-1, año actual] — en 2028 el 2026 desaparecía del filtro).
  useEffect(() => {
    if (!cliente || !modoExterno) return;
    let vigente = true;
    (async () => {
      const anioActual = new Date().getFullYear();
      const fallback = [anioActual - 1, anioActual].filter(a => a >= 2025);
      try {
        const res = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/anios`);
        const data = await res.json();
        const anios: number[] = (data?.data?.anios || []).map((a: unknown) => Number(a)).filter((a: number) => Number.isInteger(a));
        if (!vigente) return;
        setAniosDisponibles(anios.length ? anios : fallback);
        const porDefecto = anios.length
          ? (anios.includes(anioActual) ? anioActual : Math.max(...anios))
          : anioActual;
        // Solo si el default de arrastre (año calendario) no es el resuelto:
        // el usuario todavía no ha tocado nada (es la carga inicial).
        setAniosSeleccionados([porDefecto]);
        setFiltrosAplicados({ anios: [porDefecto], meses: [] });
      } catch {
        if (vigente) setAniosDisponibles(fallback);  // backend viejo o error: como antes
      } finally {
        if (vigente) {
          setAniosResueltos(true);
          setCargando(false);
        }
      }
    })();
    return () => { vigente = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteId]);

  // Al cambiar la trazabilidad del uso, re-consultar (el backend busca en
  // TODO el histórico: los filtros de Año/Mes no aplican a esa consulta).
  useEffect(() => {
    if (cliente && !modoExterno) obtenerUsoVehiculos(trazaUsoActiva);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trazaUsoActiva]);

  // Autocomplete de destinatarios: el texto ya llega DEBOUNCED desde
  // InputDestinatario (estado local — las teclas no re-renderizan el
  // dashboard); acá solo se consulta (>= 5 letras, ~4ms con la caché).
  useEffect(() => {
    if (!destDropdownAbierto) return;
    const q = busquedaDest.trim();
    if (q.length < 5) {
      setOpcionesDest([]);
      setCargandoDest(false);
      return;
    }
    let vigente = true;
    // «Buscando…» solo si la búsqueda tarda de verdad (>250ms): con la caché
    // en memoria la respuesta es de ms y el texto no debe parpadear.
    const tCargando = setTimeout(() => { if (vigente) setCargandoDest(true); }, 250);
    (async () => {
      try {
        const params = new URLSearchParams({ q });
        if (modoExterno) {
          const u = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/)?.[2];
          if (u) params.set('usuario', u);
        }
        const res = await fetchAuth(`${process.env.NEXT_PUBLIC_API_BASE_URL}/indicadores-cliente/${clienteId}/destinatarios?${params.toString()}`);
        const j = await res.json().catch(() => null);
        if (vigente) setOpcionesDest(j?.data?.destinatarios || []);
      } catch {
        if (vigente) setOpcionesDest([]);
      } finally {
        clearTimeout(tCargando);
        if (vigente) setCargandoDest(false);
      }
    })();
    return () => { vigente = false; clearTimeout(tCargando); };
  }, [busquedaDest, destDropdownAbierto, clienteId, modoExterno]);

  // El informe de guías viaja junto con /cajas desde la CARGA INICIAL (el
  // gráfico On Time lo necesita) — salvo cuando hay trazabilidad activa, que
  // es una consulta aparte del usuario. (2026-10-30) El ZOOM DE DÍA del
  // portal también re-consulta: con `dia` el backend recalcula TODO el
  // payload para ese día (resumen, series y OT por ciudad/destinatario).
  useEffect(() => {
    // (2026-12-30) `aniosResueltos`: en el portal externo el primer fetch
    // espera a conocer el año con datos (default) — sin esto se consultaba el
    // año calendario vacío y luego se re-consultaba el bueno.
    if (cliente && !trazaActiva && aniosResueltos) obtenerInformeGuias();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrosAplicados, clienteId, diaOT, diaCampoOT, destAplicado, tipoServAplicado, aniosResueltos]);

  const alternarInforme = () => {
    setInformeAbierto(o => !o);
  };

  // Trazabilidad: aplicar la búsqueda (Enter o botón) y limpiarla.
  const aplicarTraza = () => {
    const v = inputTraza.trim();
    setTrazaActiva(v || null);
  };
  const limpiarTraza = () => {
    setInputTraza('');
    setTrazaActiva(null);
  };

  // Al cambiar la trazabilidad, re-consultar SOLO la tabla (busca en TODO el
  // histórico; el gráfico OT y los tiles siguen siendo del período filtrado).
  // Al limpiar, se restaura el informe del período.
  useEffect(() => {
    if (!cliente) return;
    if (trazaActiva) buscarTrazaGuias(trazaActiva);
    else obtenerInformeGuias();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trazaActiva]);

  const aplicarFiltros = () => {
    setGrupoAplicado(grupoSeleccionado);
    setDestAplicado(destSel);
    setTipoServAplicado(tipoServSel);
    setFiltrosAplicados({ anios: aniosSeleccionados, meses: mesesSeleccionados });
  };

  // Quitar el filtro de cliente final (miga): limpia borrador y aplicado.
  const quitarDestMiga = () => {
    setDestSel([]);
    setDestAplicado([]);
  };

  // Quitar el filtro de tipo de servicio (miga): limpia borrador y aplicado
  // (tipoServAplicado está en las deps del useEffect → re-consulta solo).
  const quitarTipoServMiga = () => {
    setTipoServSel([]);
    setTipoServAplicado([]);
  };

  // Quitar el grupo de las migas: sincroniza el dropdown y re-consulta (pisa
  // filtrosAplicados con un objeto NUEVO de los mismos valores para que el
  // useEffect del informe reaccione — el grupo NO viaja en filtrosAplicados).
  const quitarGrupoMiga = () => {
    setGrupoSeleccionado(null);
    setGrupoAplicado(null);
    setFiltrosAplicados(prev => ({ ...prev }));
  };

  // ── Breadcrumb de período (2026-10-30 rediseño UX) ──
  // La navegación reemplazó a las migas-chip de año/mes/día: la ruta
  // «Histórico › 2026 › Septiembre › 25 de septiembre» vuelve a cada nivel
  // (cada nivel anterior es clicable, el último es la ubicación actual).
  // Todos aplican DE INMEDIATO (sin pasar por «Filtrar») y sincronizan los
  // dropdowns; sin años/meses → todo el histórico (mismo contrato backend).
  const irAHistorico = () => {
    setAniosSeleccionados([]);
    setMesesSeleccionados([]);
    setFiltrosAplicados({ anios: [], meses: [] });
    setDiaOT(null);
    setVistaOT('mensual');
  };
  const irAlAnio = () => {
    setMesesSeleccionados([]);
    setFiltrosAplicados(prev => ({ ...prev, meses: [] }));
    setDiaOT(null);
    setVistaOT('mensual');
  };
  const irAlMes = () => {
    setDiaOT(null);
    setVistaOT('diaria');
  };

  // ── Migas de filtro individuales (2026-12-18) ──
  // Cada filtro aplicado (años y meses uno a uno, el día del zoom, y los ya
  // existentes) aparece como chip removible: quitar UNO preserva TODOS los
  // demás y re-consulta al instante — nunca reinicia la consulta completa.
  // Mismo patrón que quitarGrupoMiga: pisa filtrosAplicados con objeto nuevo
  // para que el useEffect del informe reaccione a la referencia.
  const quitarAnioMiga = (anio: number) => {
    setAniosSeleccionados(prev => prev.filter(a => a !== anio));
    setFiltrosAplicados(prev => ({ ...prev, anios: prev.anios.filter(a => a !== anio) }));
  };
  const quitarMesMiga = (mes: number) => {
    setMesesSeleccionados(prev => prev.filter(m => m !== mes));
    setFiltrosAplicados(prev => ({ ...prev, meses: prev.meses.filter(m => m !== mes) }));
    // El día del zoom pertenece a su mes: sin el mes, el día no se puede
    // mantener (la serie diaria re-consultada ya no lo trae).
    if (diaOT && new Date(`${diaOT}T00:00:00`).getMonth() + 1 === mes) setDiaOT(null);
  };
  const quitarDiaMiga = () => {
    setDiaOT(null);
    setDiaCampoOT('emision'); // vuelve al origen por defecto
  };

  // ── (2026-12-18) Chips de filtros activos: remociÓN INDIVIDUAL por VALOR
  // (destinatario y tipo de servicio pueden traer varios) y «Limpiar filtros».
  // Mismo patrón que las migas: solo se toca el estado del filtro al que
  // pertenece el chip — los demás quedan intactos y el useEffect re-consulta.
  const quitarDestValor = (v: string) => {
    setDestSel(prev => prev.filter(x => x !== v));
    setDestAplicado(prev => prev.filter(x => x !== v));
  };
  const quitarTipoServValor = (v: string) => {
    setTipoServSel(prev => prev.filter(x => x !== v));
    setTipoServAplicado(prev => prev.filter(x => x !== v));
  };
  // (2026-12-18, ajuste del área) «Limpiar filtros» vuelve al estado INICIAL
  // de la página (los defaults de carga), NO al histórico vacío: año actual,
  // sin mes, y el «CARGA» por defecto del portal externo de Kabi.
  // (2026-12-30) El año default = el actual SOLO si ya tiene guías; si no, el
  // último año con datos (mismo criterio de la carga inicial del portal).
  const limpiarFiltros = () => {
    const anioActual = new Date().getFullYear();
    const porDefecto = !aniosDisponibles.length || aniosDisponibles.includes(anioActual)
      ? anioActual
      : Math.max(...aniosDisponibles);
    const tiposDefault = modoExterno && clienteId === 'fresenius-kabi' ? ['CARGA'] : [];
    setAniosSeleccionados([porDefecto]);
    setMesesSeleccionados([]);
    setFiltrosAplicados({ anios: [porDefecto], meses: [] });
    setDiaOT(null);
    setVistaOT('mensual');
    setGrupoSeleccionado(null);
    setGrupoAplicado(null);
    setDestSel([]);
    setDestAplicado([]);
    setTipoServSel(tiposDefault);
    setTipoServAplicado(tiposDefault);
    setSegSelOT(new Set());
    limpiarTraza();
  };

  // Etiquetas cortas de la ruta (multi-selección → «3 años» / «3 meses»).
  const lblAnios = filtrosAplicados.anios.length === 1
    ? String(filtrosAplicados.anios[0])
    : `${filtrosAplicados.anios.length} años`;
  const lblMeses = filtrosAplicados.meses.length === 1
    ? MESES.find(m => m.valor === filtrosAplicados.meses[0])?.nombre ?? 'Mes'
    : `${filtrosAplicados.meses.length} meses`;

  // Resumen discreto de los filtros aplicados (se ve en el toggle de filtros
  // contraído en móvil).
  const resumenFiltros = useMemo(() => {
    const p: string[] = [];
    if (filtrosAplicados.anios.length > 0) p.push(lblAnios);
    if (filtrosAplicados.meses.length > 0) p.push(lblMeses);
    if (grupoAplicado) p.push(grupoAplicado);
    if (tipoServAplicado.length === 1) p.push(tipoServAplicado[0]);
    else if (tipoServAplicado.length > 1) p.push(`${tipoServAplicado.length} tipos`);
    if (trazaActiva) p.push('🔎 traza');
    return p.length ? p.join(' · ') : 'Sin filtros';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtrosAplicados, grupoAplicado, tipoServAplicado, trazaActiva, lblAnios, lblMeses]);

  // ── Serie OT por período ──
  // Desde 2026-10-29 los buckets los agrega el BACKEND sobre la pasada
  // completa del período (serie_mensual/serie_diaria del /guias) — antes se
  // agrupaban acá con TODAS las filas (cap 20k) en el navegador. Bucket =
  // fecha de ENTREGA (fallback emisión); % OT solo sobre evaluables.
  const [vistaOT, setVistaOT] = useState<'mensual' | 'diaria'>('mensual');

  // ── (2026-12-18) Modo global «OT ajustado / OT ácido» ──
  // El ÁCIDO es como se calculaba ANTES del ajuste de la cita de entrega:
  // todo juzgado contra la promesa de TARIFA. Se activa con UN botón en el
  // panel de filtros y afecta TODO el dashboard: OT por período (despacho),
  // On Time vs meta, tacómetro, ciudad/destinatario y el modal de
  // destinatario. De PRIMERA vista va el AJUSTADO (el oficial).
  const [otAcido, setOtAcido] = useState(false);
  const serieOTAcidaActiva = serieOTMensualAcida.length > 0 || serieOTDiariaAcida.length > 0;

  // Serie del gráfico «OT por período · Fecha despacho» según el modo.
  const dataOT = useMemo(
    () => (vistaOT === 'mensual'
      ? (otAcido ? serieOTMensualAcida : serieOTMensual)
      : (otAcido ? serieOTDiariaAcida : serieOTDiaria)),
    [vistaOT, otAcido, serieOTDiaria, serieOTMensual, serieOTDiariaAcida, serieOTMensualAcida]
  );

  // ── (2026-12-18) Segundo gráfico: MISMO On Time por período pero bucketeado
  // por FECHA DE PROMESA (la fecha contra la que se juzgó cada guía — cita si
  // la hay, si no la promesa de tarifa/fallback). (2026-12-19) La vista
  // Mensual/Diario es UNA y COMPARTIDA con el de despacho (`vistaOT`): clic
  // en una barra mensual (o el toggle) de CUALQUIER de los dos pasa AMBOS a
  // Diario — antes el gemelo tenía vista propia y se quedaba en Mensual.
  // Mismo filtro de leyenda y mismos clics. Guías sin promesa evaluable no
  // tienen fecha → no aparecen en esta serie (en la de despacho sí).
  const dataOTPromesa = useMemo(
    () => (vistaOT === 'mensual' ? serieOTMensualPromesa : serieOTDiariaPromesa),
    [vistaOT, serieOTDiariaPromesa, serieOTMensualPromesa]
  );

  // Bucket del día en zoom (si el filtro cambió y el día ya no existe, cae a
  // null y el gráfico vuelve solo a la vista diaria) — según el modo global.
  // (2026-12-19) Bucket del día activo SEGÚN EL ORIGEN del zoom: emisión →
  // serie diaria (ácida con el toggle); promesa → serie diaria por promesa
  // (el gemelo no tiene variante ácida). Lo usan el zoom horizontal, el
  // tacómetro, el breadcrumb, los chips y el Excel del OT.
  const bucketDiaOT = useMemo(
    () => (diaOT
      ? (diaCampoOT === 'promesa'
          ? serieOTDiariaPromesa
          : (otAcido ? serieOTDiariaAcida : serieOTDiaria)
        ).find(b => b.periodo === diaOT) ?? null
      : null),
    [diaOT, diaCampoOT, otAcido, serieOTDiaria, serieOTDiariaAcida, serieOTDiariaPromesa]
  );

  // Filtro de leyenda del OT (2026-10-30): los términos de la leyenda son
  // seleccionables — uno o varios — y el gráfico muestra SOLO esos segmentos
  // (barras, tooltip, etiqueta de total y zoom de día). Set vacío = todos.
  // Como el zoom de día, es puramente visual: persiste al cambiar Mensual ↔
  // Diario ↔ Día y NO viaja en ningún fetch (la base no cambia).
  const [segSelOT, setSegSelOT] = useState<Set<string>>(new Set());
  // Leyenda del OT plegable en MÓVIL (desktop siempre visible) — mismo patrón
  // que filtrosAbiertos.
  const [leyendaOTAbierta, setLeyendaOTAbierta] = useState(
    () => (typeof window === 'undefined' ? true : window.innerWidth > 768)
  );
  const alternarSegmentoOT = (clave: string) => {
    setSegSelOT(prev => {
      const s = new Set(prev);
      if (s.has(clave)) s.delete(clave); else s.add(clave);
      return s;
    });
  };
  // (2026-12-18) Segmentos del MODO activo: con OT ácido entra «No cumplieron
  // cita» (la medición estricta cuenta la franja incumplida como
  // incumplimiento evaluable); el ajustado mide por día y no lo lleva.
  // TODOS los consumidores (leyenda, barras, tooltip, zoom de día, exports)
  // usan esta lista — el segmento solo existe donde la serie lo trae.
  const segmentosOTVista = useMemo(
    () => (otAcido
      ? [
          ...SEGMENTOS_OT.slice(0, 3),
          { clave: 'noCumplieronCita', color: '#DB2777', etiqueta: 'No cumplieron cita', explica: 'Entregadas el día de la cita pero DESPUÉS del cierre de la franja horaria — incumplimiento evaluable (solo en OT ácido)' },
          ...SEGMENTOS_OT.slice(3),
        ] as typeof SEGMENTOS_OT
      : SEGMENTOS_OT),
    [otAcido]
  );
  const segActivosOT = useMemo(
    () => segmentosOTVista.filter(s => segSelOT.size === 0 || segSelOT.has(s.clave as string)),
    [segSelOT, segmentosOTVista]
  );
  // Datos con el total de la selección (para la etiqueta encima de la pila).
  // `|| 0`: claves opcionales (ácido/devolución) ausentes con backend viejo.
  const dataOTVis = useMemo(
    () =>
      dataOT.map(b => ({
        ...b,
        totalSel: segActivosOT.reduce((acc, s) => acc + ((b[s.clave] as number) || 0), 0),
      })),
    [dataOT, segActivosOT]
  );
  // Ídem para el gemelo por fecha de promesa (mismo filtro de leyenda).
  const dataOTPromesaVis = useMemo(
    () =>
      dataOTPromesa.map(b => ({
        ...b,
        totalSel: segActivosOT.reduce((acc, s) => acc + ((b[s.clave] as number) || 0), 0),
      })),
    [dataOTPromesa, segActivosOT]
  );

  // (2026-12-18) Leyenda interactiva COMPARTIDA: los DOS gráficos de On Time
  // (despacho y promesa) renderizan sus botones de estado con este helper —
  // mutan el MISMO `segSelOT`, así filtrar en uno filtra el otro (y de paso
  // ciudad/destinatario y el modal de destinatario). Rediseño UX 2026-10-30:
  // chips compactos, multi-selección, colapsable en móvil; `id` distingue los
  // aria-controls de cada instancia.
  const renderLeyendaOT = (id: string, pista: string) => (
    <div className="DC-otLeyenda">
      <button
        type="button"
        className="DC-otLeyendaToggle"
        onClick={() => setLeyendaOTAbierta(a => !a)}
        aria-expanded={leyendaOTAbierta}
        aria-controls={`dc-ot-leyenda-${id}`}
      >
        <span aria-hidden="true">▤</span> Estados
        <span className="DC-otLeyendaResumen">
          {segSelOT.size > 0 ? `${segActivosOT.length} de ${segmentosOTVista.length} visibles` : `${segmentosOTVista.length} en total`}
        </span>
        <span className="DC-otLeyendaFlecha" style={{ transform: leyendaOTAbierta ? 'rotate(180deg)' : 'none' }}>▾</span>
      </button>
      <div id={`dc-ot-leyenda-${id}`} className={`DC-otLeyendaChips ${leyendaOTAbierta ? '' : 'DC-otLeyendaOcultos'}`}>
        {segmentosOTVista.map(s => {
          const activo = segSelOT.size === 0 || segSelOT.has(s.clave as string);
          const sel = segSelOT.size > 0 && activo;
          return (
            <button
              key={s.clave}
              type="button"
              className={`DC-otChip ${!activo ? 'DC-otChipOff' : ''}`}
              style={sel ? { borderColor: `${s.color}80`, background: `${s.color}14` } : undefined}
              onClick={() => alternarSegmentoOT(s.clave as string)}
              title={`${s.explica}
${sel ? 'Quitar de la selección' : 'Ver solo este estado (toca varios para combinar)'} — el filtro aplica a AMBOS gráficos de On Time`}
            >
              <span className="DC-otChipPunto" style={{ background: s.color }} aria-hidden="true" />
              {s.etiqueta}
            </button>
          );
        })}
      </div>
      <div className="DC-otLeyendaInfo">
        {segSelOT.size > 0 ? (
          <button type="button" className="DC-otLeyendaTodo" onClick={() => setSegSelOT(new Set())} title="Volver a ver todos los estados">
            ↺ Ver todos
          </button>
        ) : (
          <span>Toca un estado para filtrar</span>
        )}
        <span className="DC-otLeyendaBarra">{pista}</span>
      </div>
    </div>
  );

  // Filas del gráfico horizontal del día: un segmento >0 por barra (respeta
  // el filtro de leyenda).
  const segmentosDiaOT = useMemo(
    () =>
      bucketDiaOT
        ? segmentosOTVista
            .filter(s => segSelOT.size === 0 || segSelOT.has(s.clave as string))
            .map(s => ({ etiqueta: s.etiqueta, color: s.color, cantidad: (bucketDiaOT[s.clave] as number) || 0 }))
            .filter(s => s.cantidad > 0)
        : [],
    [bucketDiaOT, segSelOT, segmentosOTVista]
  );

  // Clic en una barra mensual del OT → APLICA el filtro real de ese mes (Año+Mes
  // quedan marcados en los dropdowns y viajan en el fetch — sin estado paralelo
  // de zoom) y pasa a la vista diaria, que llega ya acotada del backend.
  // Clic en una barra DIARIA → zoom de ese día: barras horizontales con sus
  // segmentos (sin fetch, todo sale de la serie diaria).
  // (2026-12-19) `clicBarraOTPromesa`: MISMO contrato para el gemelo «· Fecha
  // promesa» — el día del zoom lleva origen 'promesa' (corte por la fecha
  // contra la que se juzgó, param `dia_promesa` del backend).
  const aplicarMesOT = (periodo: string) => {
    const [a, m] = periodo.split('-').map(Number);
    setAniosSeleccionados([a]);
    setMesesSeleccionados([m]);
    setFiltrosAplicados({ anios: [a], meses: [m] });
    setDiaOT(null);
  };
  const clicBarraOT = (estado: any) => {
    const periodo = String(estado?.activeLabel ?? '');
    if (vistaOT === 'mensual' && /^\d{4}-\d{2}$/.test(periodo)) {
      aplicarMesOT(periodo);
      setVistaOT('diaria');
    } else if (vistaOT === 'diaria' && /^\d{4}-\d{2}-\d{2}$/.test(periodo)) {
      setDiaCampoOT('emision');
      setDiaOT(periodo);
    }
  };
  const clicBarraOTPromesa = (estado: any) => {
    const periodo = String(estado?.activeLabel ?? '');
    // (2026-12-19) Misma VISTA compartida: el mes aplica en un gráfico pasa
    // AMBOS a Diario.
    if (vistaOT === 'mensual' && /^\d{4}-\d{2}$/.test(periodo)) {
      aplicarMesOT(periodo);
      setVistaOT('diaria');
    } else if (vistaOT === 'diaria' && /^\d{4}-\d{2}-\d{2}$/.test(periodo)) {
      setDiaCampoOT('promesa');
      setDiaOT(periodo);
    }
  };
  // (2026-12-19) Vista UNICA compartida por los dos gráficos: el toggle de
  // cualquiera cambia ambos; cambiar de vista baja el zoom de día venga de
  // donde venga (se está dejando el contexto del día).
  const alternarVistaOT = (v: 'mensual' | 'diaria') => {
    setVistaOT(v);
    setDiaOT(null);
  };
  // (2026-12-18) Clic DIRECTO en un SEGMENTO (estado) de la barra apilada: en
  // vista diaria abre el modal del detalle de ese día+estado SIN pasar por las
  // barras horizontales del zoom de día (queda de fondo detrás del modal); en
  // vista mensual mantiene el zoom de mes (el detalle es de DÍA, no hay aún).
  // (2026-12-19) Variante promesa para el gemelo (mismo modal, base del día
  // filtrada por fecha_promesa).
  const clicSegmentoOT = (etiqueta: string, data: any) => {
    const periodo = String(data?.payload?.periodo ?? data?.activeLabel ?? '');
    if (vistaOT === 'mensual' && /^\d{4}-\d{2}$/.test(periodo)) {
      aplicarMesOT(periodo);
      setVistaOT('diaria');
    } else if (vistaOT === 'diaria' && /^\d{4}-\d{2}-\d{2}$/.test(periodo)) {
      setDiaCampoOT('emision');
      setDiaOT(periodo);
      abrirDetalleSegmento(etiqueta, periodo, 'emision');
    }
  };
  const clicSegmentoOTPromesa = (etiqueta: string, data: any) => {
    const periodo = String(data?.payload?.periodo ?? data?.activeLabel ?? '');
    if (vistaOT === 'mensual' && /^\d{4}-\d{2}$/.test(periodo)) {
      aplicarMesOT(periodo);
      setVistaOT('diaria');
    } else if (vistaOT === 'diaria' && /^\d{4}-\d{2}-\d{2}$/.test(periodo)) {
      setDiaCampoOT('promesa');
      setDiaOT(periodo);
      abrirDetalleSegmento(etiqueta, periodo, 'promesa');
    }
  };

  // % OT por período para etiqueta y tooltip (2026-10-31): evaluables YA
  // incluye a «con novedad» (auto-cumplen: numerador y denominador).
  const pctOT = (d: { cumplieron: number; conNovedad: number; evaluables: number }) => {
    // 1 decimal (2026-10-30: antes redondeaba a entero y el gráfico de meta
    // mostraba "79,0" — un decimal falso sobre un entero).
    return d.evaluables > 0 ? Math.round(((d.cumplieron + d.conNovedad) / d.evaluables) * 1000) / 10 : null;
  };

  // ── Uso de vehículos: agregaciones de los 4 niveles del drill-down ──
  // Todas se calculan en el frontend desde las filas de /uso-vehiculos.

  // Acumulador común: {sumaUso, viajes} promediando uso_pct (null no evalúa).
  type BucketUso = { sumaUso: number; viajes: number; sumaKg: number };
  const acumularUso = (b: BucketUso, f: FilaUso) => {
    if (f.uso_pct != null) b.sumaUso += f.uso_pct;
    b.viajes += 1;
    b.sumaKg += f.kg_reales || 0;
  };
  const aBucket = (m: Map<string, BucketUso>) =>
    [...m.entries()]
      .map(([clave, b]) => ({ clave, uso: b.sumaUso > 0 ? b.sumaUso / b.viajes : null, viajes: b.viajes, kgProm: b.viajes ? b.sumaKg / b.viajes : 0 }))
      .sort((a, b) => a.clave.localeCompare(b.clave));

  // Nivel 1: promedio de uso por tipo solicitado — ordenado de MENOR a MAYOR
  // uso (el peor aprovechado primero; SIN TIPO, sin % evaluable, al final).
  const usoPorTipo = useMemo(() => {
    const m = new Map<string, BucketUso>();
    for (const f of filasUso) {
      const b = m.get(f.tipo_solicitado) || { sumaUso: 0, viajes: 0, sumaKg: 0 };
      acumularUso(b, f);
      m.set(f.tipo_solicitado, b);
    }
    return aBucket(m).sort((a, b) => {
      if (a.uso == null) return 1;
      if (b.uso == null) return -1;
      return a.uso - b.uso;
    });
  }, [filasUso]);

  // Filas del tipo seleccionado (nivel ≥ 2 del drill-down).
  const filasTipoUso = useMemo(
    () => (drillUso.tipo ? filasUso.filter(f => f.tipo_solicitado === drillUso.tipo) : []),
    [filasUso, drillUso.tipo],
  );

  // Nivel 2: promedio de uso del tipo por período (mensual o diario).
  const usoPorPeriodo = useMemo(() => {
    if (!drillUso.tipo) return [];
    const largo = vistaUso === 'diaria' ? 10 : 7;
    const m = new Map<string, BucketUso>();
    for (const f of filasTipoUso) {
      const clave = (f.fecha || '').slice(0, largo);
      if (!clave) continue;
      const b = m.get(clave) || { sumaUso: 0, viajes: 0, sumaKg: 0 };
      acumularUso(b, f);
      m.set(clave, b);
    }
    return aBucket(m);
  }, [filasTipoUso, drillUso.tipo, vistaUso]);

  // Filas del período seleccionado (nivel ≥ 3).
  const filasPeriodoUso = useMemo(
    () => (drillUso.periodo ? filasTipoUso.filter(f => (f.fecha || '').startsWith(drillUso.periodo!)) : []),
    [filasTipoUso, drillUso.periodo],
  );

  // Nivel 3: promedio de uso por destino (tipo + período).
  const usoPorDestino = useMemo(() => {
    if (!drillUso.periodo) return [];
    const m = new Map<string, BucketUso>();
    for (const f of filasPeriodoUso) {
      const clave = f.destino || '(SIN DESTINO)';
      const b = m.get(clave) || { sumaUso: 0, viajes: 0, sumaKg: 0 };
      acumularUso(b, f);
      m.set(clave, b);
    }
    // Barras horizontales de MENOR a MAYOR uso: recharts pinta el PRIMER dato
    // del arreglo arriba → orden asc deja las más subutilizadas primero.
    return aBucket(m).sort((a, b) => {
      if (a.uso == null) return 1;
      if (b.uso == null) return -1;
      return a.uso - b.uso;
    });
  }, [filasPeriodoUso, drillUso.periodo]);

  // Nivel 4: tabla casi a nivel consecutivo (tipo + período + destino).
  const filasDestinoUso = useMemo(
    () => (drillUso.destino
      ? filasPeriodoUso
          .filter(f => (f.destino || '(SIN DESTINO)') === drillUso.destino)
          .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
      : []),
    [filasPeriodoUso, drillUso.destino],
  );

  // Rango de filas del alcance actual del drill-down (para el export).
  const filasUsoAlcance = drillUso.destino ? filasDestinoUso : drillUso.periodo ? filasPeriodoUso : drillUso.tipo ? filasTipoUso : filasUso;

  // Tooltips del drill-down de uso (mismo look que el de OT/cajas).
  // Los tres niveles comparten bucket {clave, uso, viajes, kgProm}.
  const cuerpoTooltipUso = (titulo: string, d: { uso: number | null; viajes: number; kgProm: number }, extra?: string) => (
    <div className="IG-tooltipSerie">
      <p className="IG-tooltipSerieFecha">{titulo}</p>
      <p>
        <span className="IG-tooltipEtapa" style={{ background: colorUso(d.uso) }} />
        % uso promedio: <b>{d.uso == null ? '—' : `${Math.round(d.uso)}%`}</b>
      </p>
      <p className="IG-tooltipSerieSub">
        Viajes: {formatearEntero(d.viajes)} · Kg promedio: {formatearEntero(Math.round(d.kgProm))}{extra ? ` · Tope: ${extra}` : ''}
      </p>
      <p className="IG-tooltipSerieSub DC-usoTipClic">Clic para ver el detalle ↓</p>
    </div>
  );

  const tooltipUsoTipo = (props: any) => {
    if (!props.active || !props.payload?.length) return null;
    const d = props.payload[0].payload as { clave: string; uso: number | null; viajes: number; kgProm: number };
    return cuerpoTooltipUso(d.clave, d, TOPES_USO[d.clave] ? `${formatearEntero(TOPES_USO[d.clave])} kg` : undefined);
  };

  const tooltipUsoPeriodo = (props: any) => {
    if (!props.active || !props.payload?.length) return null;
    const d = props.payload[0].payload as { clave: string; uso: number | null; viajes: number; kgProm: number };
    let titulo = d.clave;
    try {
      titulo = format(parseISO(d.clave + (d.clave.length === 7 ? '-01' : '')), vistaUso === 'diaria' ? "d 'de' MMMM yyyy" : 'MMMM yyyy', { locale: es });
    } catch { /* clave cruda */ }
    return cuerpoTooltipUso(`${drillUso.tipo} · ${titulo}`, d, TOPES_USO[drillUso.tipo || ''] ? `${formatearEntero(TOPES_USO[drillUso.tipo!])} kg` : undefined);
  };

  const tooltipUsoDestino = (props: any) => {
    if (!props.active || !props.payload?.length) return null;
    const d = props.payload[0].payload as { clave: string; uso: number | null; viajes: number; kgProm: number };
    return cuerpoTooltipUso(d.clave, d);
  };

  // Export Excel del alcance visible del drill-down.
  const exportarUsoExcel = async () => {
    track('export_excel', { origen: 'uso_vehiculos' });
    const XLSX = await import('xlsx');
    const datos = filasUsoAlcance.map(f => ({
      'Vehículo': f.consecutivo_vehiculo,
      'Fecha': f.fecha ? formatearFechaExcel(f.fecha) : '',
      '% Uso': f.uso_pct ?? '',
      'Destino': f.destino || '',
      'Veh Solicitado': f.tipo_solicitado,
      'Kg Reales': f.kg_reales,
      // Un viaje puede ser UN pedido Vulcano repartido en varias entregas
      // (mismo numero_pedido en todos los docs): se listan los ÚNICOS.
      'Pedidos Vulcano': [...new Set((f.pedidos || []).map(p => p.pedido_vulcano).filter(Boolean))].join(', '),
      'Destinatarios (kg)': (f.pedidos || []).map(p => `${p.destinatario || p.pedido || '?'} (${formatearEntero(p.kilos)})`).join(' · '),
      'Entregas (guías)': (f.pedidos || []).map(p => p.entrega).filter(Boolean).join(', '),
      'Categoría (por kg)': f.categoria_real,
      'Costo Vehículo': f.costo_vehiculo || '',
      'Costo Teórico': f.costo_teorico || '',
      'Sobrecosto': f.sobrecosto || 0,
    }));
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(datos);
    ws['!cols'] = [{ wch: 26 }, { wch: 12 }, { wch: 18 }, { wch: 15 }, { wch: 10 }, { wch: 34 }, { wch: 26 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Uso vehículos');
    XLSX.writeFile(wb, `uso_vehiculos_${clienteId}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  // Rango de fechas aplicado (para el título del gráfico OT): "2026" o
  // "ene–mar 2026" según los filtros de Año/Mes activos.
  const rangoFiltros = useMemo(() => {
    const anios = filtrosAplicados.anios;
    const meses = filtrosAplicados.meses;
    if (anios.length === 0) return 'Todo el histórico';
    if (meses.length === 0) return anios.length === 1 ? String(anios[0]) : anios.join(', ');
    const nombres = meses
      .slice().sort((a, b) => a - b)
      .map(m => MESES.find(x => x.valor === m)?.nombre.slice(0, 3).toLowerCase())
      .join('–');
    return `${nombres} ${anios.length === 1 ? anios[0] : '(' + anios.join(', ') + ')'}`;
  }, [filtrosAplicados]);

  // Tooltip del gráfico OT: período, cada estado con su conteo (solo >0 para
  // no llenar de ceros; solo los segmentos del filtro de leyenda) y el pie con
  // evaluables / % OT / total — con leyenda filtrada: Selección de Total y el
  // % OT recalculado sobre los segmentos OT seleccionados.
  // ── (2026-10-30) Portal de clientes: gauge del OT + barras por campo ──
  // Color del % OT por umbral (gauge y barras): ≥90 verde, ≥75 amarillo
  // warning, <75 rojo. (2026-11-05) Paleta del sistema de diseño Integra
  // (#16A34A/#F2D200/#DC2626).
  const colorOT = (pct: number) => (pct >= 90 ? '#16A34A' : pct >= 75 ? '#F2D200' : '#DC2626');
  // Variante TEXTO de colorOT: el amarillo #F2D200 sobre fondo blanco no se
  // lee — para cifras/etiquetas fuera de la barra se usa el ocre del badge.
  const colorOTTexto = (pct: number) => (pct >= 90 ? '#065F46' : pct >= 75 ? '#854D0E' : '#B91C1C');
  // (2026-12-19) Variantes NULL-SAFE para OTPorCampo: los grupos SOLO-pendientes
  // (sin entregas juzgadas) viajan con pct null — gris neutro, sin semáforo.
  const colorOTCampo = (pct: number | null) => (pct == null ? '#9CA3AF' : colorOT(pct));
  const colorOTCampoTexto = (pct: number | null) => (pct == null ? '#6B7280' : colorOTTexto(pct));
  const pctCampoTxt = (pct: number | null) => (pct == null ? '—' : `${pct.toFixed(1).replace('.', ',')}%`);
  // (2026-10-30) Escala alineada a la META (96): la usan el tacómetro On Time
  // y las barras del «On Time vs meta». Distinta de colorOT (ciudad/destinatario).
  const colorMetaOT = (pct: number) => (pct >= 96 ? '#16A34A' : pct >= 90 ? '#F2D200' : '#DC2626');

  // % del gauge: el del DÍA en zoom si hay, si no el del período filtrado
  // (resumen.ot_pct — «con novedad» cuentan como cumplidas).
  const gaugeOT = useMemo(() => {
    if (diaOT && bucketDiaOT) {
      // 1 decimal (mismo formato del resumen): redondeo a décimas, no enteros.
      const b = bucketDiaOT;
      const pct = b.evaluables > 0 ? Math.round(((b.cumplieron + b.conNovedad) / b.evaluables) * 1000) / 10 : null;
      return {
        pct,
        cumplidas: pct != null ? b.cumplieron + b.conNovedad : null,
        evaluables: b.evaluables,
        alcance: format(parseISO(diaOT), "d 'de' MMMM yyyy", { locale: es }),
      };
    }
    return {
      // (2026-12-18) Modo global «OT ajustado/ácido»: sin zoom, el % sale del
      // resumen gemelo correspondiente del backend.
      pct: (otAcido ? resumenGuias?.ot_acido_pct : resumenGuias?.ot_pct) ?? null,
      cumplidas: resumenGuias
        ? (otAcido
            ? (resumenGuias.ot_acido_cumplen || 0)
            : resumenGuias.ot_cumplen) + resumenGuias.ot_justificadas
        : null,
      evaluables: resumenGuias
        ? (otAcido
            ? (resumenGuias.ot_acido_cumplen || 0) + (resumenGuias.ot_acido_no_cumplen || 0)
              + (resumenGuias.ot_acido_no_cumplen_cita || 0) + resumenGuias.ot_justificadas
            : resumenGuias.ot_cumplen + resumenGuias.ot_no_cumplen + resumenGuias.ot_justificadas)
        : null,
      alcance: rangoFiltros,
    };
  }, [diaOT, bucketDiaOT, otAcido, resumenGuias, rangoFiltros]);

  // (2026-10-30) Gráfico «On Time vs meta»: barra por período con el %
  // de cumplimiento (misma fórmula del tacómetro), ReferenceLine punteada
  // en la META 96% y barras ROJAS por debajo de ella (verdes al alcanzarla).
  // Comparte vista Mensual/Diario y serie con el gráfico OT principal.
  const META_OT = 96;
  const dataOTMeta = useMemo(
    () => dataOT.map(b => ({
      periodo: b.periodo,
      pct: pctOT(b),
      cumplidas: b.cumplieron + b.conNovedad,
      evaluables: b.evaluables,
    })),
    [dataOT]
  );
  // ── (2026-12-18) El toggle «OT ajustado / OT ácido» es GLOBAL (panel de
  // filtros): dataOT ya cambia con el modo, así que este gráfico y el
  // tacómetro lo siguen solos. ──
  // (2026-10-30) Ancho mínimo de los gráficos OT en MÓVIL: cada barra necesita
  // su espacio (mensual ~72px para la etiqueta del mes, diario ~26px) — si no
  // caben en el viewport, el contenedor (.DC-scrollOT) hace scroll horizontal
  // en vez de amontonarlas. En escritorio no aplica (undefined → ancho normal).
  const anchoMinOT = (nBarras: number, vista: 'mensual' | 'diaria' = vistaOT): number | undefined => {
    if (!esMovil) return undefined;
    const porBarra = vista === 'diaria' ? 26 : 72;
    return Math.min(Math.max(nBarras * porBarra, 320), 6000);
  };
  // (2026-10-30) Etiqueta % dentro de cada barra del «On Time vs meta»:
  // MENSUAL = diagonal -45° (de izquierda a derecha, de abajo hacia arriba);
  // DIARIA = totalmente vertical -90° (las barras son angostas y la diagonal
  // invadía a la vecina). Centrada en la barra, blanca — se lee sobre el
  // rojo/verde de la barra y sobre el fondo oscuro de la tarjeta. Barra muy
  // baja (<40px) → no se pinta (queda el tooltip).
  const etiquetaVerticalMeta = (props: any) => {
    const { x, y, width, height, value } = props;
    if (value == null || height < 40) return null;
    const angulo = vistaOT === 'diaria' ? -90 : -45;
    const cx = Number(x) + Number(width) / 2;
    const cy = Number(y) + Number(height) / 2;
    // (2026-11-05) Sobre barras AMARILLAS (#F2D200) el blanco no se lee:
    // en la franja 90-95,9 la etiqueta va en ocre (#854D0E).
    const v = Number(value);
    const fill = v >= 90 && v < 96 ? '#854D0E' : '#fff';
    return (
      <text
        x={cx}
        y={cy}
        transform={`rotate(${angulo} ${cx} ${cy})`}
        textAnchor="middle"
        dominantBaseline="central"
        fill={fill}
        fontSize={13}
        fontWeight={700}
      >
        {`${v.toFixed(1).replace('.', ',')}%`}
      </text>
    );
  };
  // (2026-10-30) Etiqueta del TOTAL de la pila del «On Time por período» en
  // vista DIARIA: totalmente vertical -90° subiendo desde el tope de la pila
  // — con barras angostas (móvil) los números horizontales se montaban entre
  // sí. En mensual sigue horizontal encima de la pila (LabelList normal).
  const etiquetaTotalDiarioOT = (props: any) => {
    const { x, y, width, value } = props;
    if (!value) return null;
    const cx = Number(x) + Number(width) / 2;
    const cy = Number(y) - 6;
    return (
      <text
        x={cx}
        y={cy}
        transform={`rotate(-90 ${cx} ${cy})`}
        textAnchor="start"
        dominantBaseline="central"
        fill="#0f1928"
        fontSize={10}
        fontWeight={700}
      >
        {`${value}`}
      </text>
    );
  };
  const tooltipOTMeta = (props: any) => {
    if (!props.active || !props.payload?.length) return null;
    const d = props.payload[0].payload as { periodo: string; pct: number | null; cumplidas: number; evaluables: number };
    const fechaTxt = vistaOT === 'diaria'
      ? format(parseISO(d.periodo), "d 'de' MMMM yyyy", { locale: es })
      : format(parseISO(d.periodo + '-01'), 'MMMM yyyy', { locale: es });
    const delta = d.pct != null ? d.pct - META_OT : null;
    return (
      <div className="IG-tooltipSerie">
        <p className="IG-tooltipSerieFecha">{fechaTxt} <span style={{ color: '#8aa0b8' }}>(emisión)</span></p>
        {d.pct != null && (
          <p><b>{d.pct.toFixed(1).replace('.', ',')}%</b> OT · {delta != null ? (delta >= 0 ? `+${delta.toFixed(1).replace('.', ',')}` : delta.toFixed(1).replace('.', ',')) : ''} vs meta 96%</p>
        )}
        <p className="IG-tooltipSerieSub">
          {formatearEntero(d.cumplidas)} de {formatearEntero(d.evaluables)} guías evaluables
        </p>
      </div>
    );
  };
  const graficoOTMeta = () => (
    <div className="IG-graficoContainer DC-metaCard">
      <div className="IG-graficoHeader">
        <div className="IG-graficoTituloWrap">
          <h2 className="IG-graficoTitulo">
            🎯 On Time vs meta
            {/* (2026-12-18) Modo del gráfico: AJUSTADO (oficial, de primeras) o
                ÁCIDO (como se calculaba antes del ajuste de la cita). */}
            <span className={`IG-graficoBadge ${otAcido ? 'DC-badgeAcido' : ''}`} title={otAcido
              ? 'OT ácido: como se calculaba ANTES del ajuste de la cita de entrega — todo juzgado contra la promesa de tarifa'
              : 'OT ajustado: el cálculo oficial (la cita de entrega manda, con franja horaria)'}>
              {otAcido ? 'OT ácido' : 'OT ajustado'}
            </span>
            <span className="IG-graficoBadge">{vistaOT === 'diaria' ? 'Diario' : 'Mensual'}</span>
            <span className="IG-graficoBadge DC-badgeRango">{rangoFiltros}</span>
          </h2>
        </div>
        <div className="IG-graficoAcciones">
          <div className="IG-toggleGrupo" role="group" aria-label="Vista On Time vs meta">
            <button className={`IG-toggleBtn ${vistaOT === 'mensual' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => alternarVistaOT('mensual')}>Mensual</button>
            <button className={`IG-toggleBtn ${vistaOT === 'diaria' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => alternarVistaOT('diaria')}>Diario</button>
          </div>
        </div>
      </div>
      <div className="DC-scrollOT">
      <div
        className="DC-swapOT DC-voltearOT"
        key={`meta-${vistaOT}-${otAcido ? 'acido' : 'ajustado'}`}
        style={{ width: '100%', height: 320, minWidth: anchoMinOT(dataOTMeta.length) }}
      >
        <ResponsiveContainer width="100%" height={320}>
          <BarChart
            data={dataOTMeta}
            margin={{ top: 24, right: 16, left: 8, bottom: 10 }}
            /* Mismo clic que el OT por período: barra mensual → aplica Año+Mes
               y salta a Diario; barra diaria → zoom de ese día. */
            onClick={clicBarraOT}
            style={{ cursor: 'pointer' }}
          >
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis
              dataKey="periodo"
              tickFormatter={(v: string) => {
                try {
                  return vistaOT === 'diaria'
                    ? format(parseISO(v), 'd MMM', { locale: es })
                    : format(parseISO(v + '-01'), 'MMM yy', { locale: es });
                } catch { return v; }
              }}
              tick={{ fontSize: 11 }}
              angle={vistaOT === 'diaria' ? -90 : 0}
              textAnchor={vistaOT === 'diaria' ? 'end' : 'middle'}
              height={vistaOT === 'diaria' ? 60 : 30}
            />
            <YAxis domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11 }} width={54} />
            <Tooltip content={tooltipOTMeta} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />
            <ReferenceLine
              y={META_OT}
              stroke="#349F4A"
              strokeDasharray="6 4"
              /* Etiqueta ARRIBA de la línea (dy negativo), pegada al extremo
                 derecho — antes quedaba debajo y se perdía. */
              label={{ value: `Meta ${META_OT}%`, fill: '#349F4A', fontSize: 11, fontWeight: 700, position: 'insideTopRight', dy: -14, dx: -6 }}
            />
            <Bar
              dataKey="pct"
              name="% OT"
              radius={[4, 4, 0, 0]}
              isAnimationActive={ANIM_BARRAS.isAnimationActive}
              animationDuration={ANIM_BARRAS.animationDuration}
              animationEasing={ANIM_BARRAS.animationEasing}
            >
              {dataOTMeta.map(d => (
                <Cell key={d.periodo} fill={d.pct == null ? '#334155' : colorMetaOT(d.pct)} />
              ))}
              <LabelList dataKey="pct" content={etiquetaVerticalMeta} />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      </div>
    </div>
  );

  // Tacómetro del OT (2026-10-30): SVG puro estilo velocímetro de vehículo —
  // dial de 240° con ticks mayores/menores con cifras (0..100), aguja con cubo
  // central y % grande al pie. (2026-11-05) Tacómetro OTIF del sistema de
  // diseño Integra: el ARCO se lee en 3 ZONAS semánticas (gris 0-65 · amarillo
  // #F2D200 65-90 · verde #349F4A 90-100) y la AGUJA fina oscura apunta el
  // valor; el % al pie conserva la escala de la meta (colorMetaOT).
  const TacometroOT = ({ pct }: { pct: number | null }) => {
    const cx = 160, cy = 150, r = 118;
    const A0 = 210, A1 = -30; // ángulos matemáticos: entrada/fin del dial
    const ang = (v: number) => A0 + (Math.max(0, Math.min(100, v)) / 100) * (A1 - A0);
    const pt = (v: number, radio: number) => {
      const a = (ang(v) * Math.PI) / 180;
      return [cx + radio * Math.cos(a), cy - radio * Math.sin(a)] as const;
    };
    const arco = (v0: number, v1: number, radio: number) => {
      const [x0, y0] = pt(v0, radio);
      const [x1, y1] = pt(v1, radio);
      const large = Math.abs(ang(v1) - ang(v0)) > 180 ? 1 : 0;
      return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${radio} ${radio} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
    };
    const val = pct ?? 0;
    const colorTexto = pct != null ? colorMetaOT(pct) : '#334155';
    const [nx, ny] = pt(val, r - 34);
    // % con UN decimal y coma (85,4%) — igual que el resumen del backend.
    const txt = pct != null ? `${pct.toFixed(1).replace('.', ',')}%` : '—';
    // (2026-10-30) viewBox ajustado al contenido real del dial: antes era
    // "0 0 320 210" (dejaba ~35px vacíos por lado y el dial ocupaba solo el
    // 79% del ancho); ahora lo llena y con alto para las cifras 0/100.
    return (
      <svg viewBox="26 0 272 232" className="DC-tacometro" role="img" aria-label={`On Time ${txt}`}>
        {/* arco en 3 ZONAS semánticas (OTIF): base / warning / meta */}
        <path d={arco(0, 65, r)} fill="none" stroke="#E5E7EB" strokeWidth={16} />
        <path d={arco(65, 90, r)} fill="none" stroke="#F2D200" strokeWidth={16} />
        <path d={arco(90, 100, r)} fill="none" stroke="#349F4A" strokeWidth={16} strokeLinecap="round" />
        {/* ticks mayores con cifra */}
        {[0, 25, 50, 75, 100].map(t => {
          const [x1, y1] = pt(t, r - 12);
          const [x2, y2] = pt(t, r - 26);
          const [tx, ty] = pt(t, r + 20);
          return (
            <g key={t}>
              <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#94a3b8" strokeWidth={2.5} />
              <text x={tx} y={ty + 4} textAnchor="middle" fontSize={11} fill="#6B7280">{t}</text>
            </g>
          );
        })}
        {/* ticks menores */}
        {[10, 20, 30, 40, 60, 70, 80, 90].map(t => {
          const [x1, y1] = pt(t, r - 12);
          const [x2, y2] = pt(t, r - 21);
          return <line key={t} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#cbd5e1" strokeWidth={1.5} />;
        })}
        {/* aguja oscura + cubo blanco (la zona la pinta el arco) */}
        <line x1={cx} y1={cy} x2={nx} y2={ny} stroke="#111827" strokeWidth={3} strokeLinecap="round" />
        <circle cx={cx} cy={cy} r={9} fill="#fff" stroke="#111827" strokeWidth={3} />
        {/* cifra central (color por meta: verde ≥96 / amarillo 90-96 / rojo <90) */}
        <text x={cx} y={cy + 54} textAnchor="middle" fontSize={34} fontWeight={800} fill={colorTexto}>
          {txt}
        </text>
      </svg>
    );
  };

  // Tooltip compartido de las barras OT por campo (ciudad/destinatario).
  // Fecha de un movimiento de la trayectoria: ISO → dd/mm/aaaa hh:mm
  // (las fechas de la línea de tiempo se mostraban en ISO).
  const fechaMov = (v?: string) => {
    if (!v) return '—';
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(String(v).trim());
    if (!m) return String(v);
    return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ''}`;
  };

  const tooltipOTCampo = (props: any) => {
    if (!props.active || !props.payload?.length) return null;
    const d = props.payload[0].payload as OTPorCampo;
    return (
      <div className="IG-tooltipSerie">
        <p className="IG-tooltipSerieFecha">{d.clave}</p>
        <p>Cumplieron: <b>{formatearEntero(d.cumplieron)}</b></p>
        <p>Cumplido con novedad: <b>{formatearEntero(d.con_novedad)}</b></p>
        {(d.devolucion_total || 0) > 0 && <p>Devolución total: <b>{formatearEntero(d.devolucion_total!)}</b></p>}
        <p>No cumplieron: <b>{formatearEntero(d.no_cumplieron)}</b></p>
        {(d.no_cumplieron_cita || 0) > 0 && <p>No cumplieron cita: <b>{formatearEntero(d.no_cumplieron_cita!)}</b></p>}
        {(d.pendientes || 0) > 0 && <p>Pendientes: <b>{formatearEntero(d.pendientes!)}</b></p>}
        {(d.pendientes_vencidas || 0) > 0 && <p>Pendientes vencidas: <b>{formatearEntero(d.pendientes_vencidas!)}</b></p>}
        {(d.no_aplica || 0) > 0 && <p>No aplica: <b>{formatearEntero(d.no_aplica!)}</b></p>}
        <p className="IG-tooltipSerieSub">
          {d.pct != null
            ? `${pctCampoTxt(d.pct)} OT · ${formatearEntero(d.cumplieron + d.con_novedad)} de ${formatearEntero(d.evaluables)} evaluables`
            : 'Sin entregas evaluables todavía'}{' · '}{formatearEntero(d.total)} guías
        </p>
      </div>
    );
  };

  // (2026-12-18) La LEYENDA-filtro del OT también acota los gráficos de abajo
  // (ciudad/destinatario): los conteos por grupo se recalculan SOLO con los
  // segmentos evaluables seleccionados (mismo criterio del % OT del tooltip).
  // Los grupos sin evaluables en la selección desaparecen; se re-ordenan por
  // el % recalculado (el orden del backend era del % completo).
  // (2026-12-19) Selección SOLO no-evaluable (Pendientes / Pendientes vencidas
  // / No aplica): los grupos AHORA viajan con esos conteos (backend) — quedan
  // los destinatarios que tienen al menos una guía del segmento elegido,
  // ordenados por ese conteo (el más cargado primero). La barra sigue
  // mostrando el % OT real del grupo sobre sus entregas ya juzgadas (null →
  // «—»: solo guías en curso). Con backend viejo (sin conteos) el gráfico
  // queda como estaba.
  const filtrarOTCampo = (data: OTPorCampo[]): OTPorCampo[] => {
    if (segSelOT.size === 0) return data;
    const tocaEvaluables = ['cumplieron', 'noCumplieron', 'noCumplieronCita', 'conNovedad', 'devolucionTotal']
      .some(k => segSelOT.has(k));
    if (tocaEvaluables) {
      return data
        .map(g => {
          const c = segSelOT.has('cumplieron') ? g.cumplieron : 0;
          const n = segSelOT.has('noCumplieron') ? g.no_cumplieron : 0;
          const ncc = segSelOT.has('noCumplieronCita') ? (g.no_cumplieron_cita || 0) : 0;
          const j = segSelOT.has('conNovedad') ? g.con_novedad : 0;
          const dt = segSelOT.has('devolucionTotal') ? (g.devolucion_total || 0) : 0;
          const evaluables = c + n + ncc + j + dt;
          return {
            ...g,
            cumplieron: c,
            no_cumplieron: n,
            no_cumplieron_cita: ncc,
            con_novedad: j,
            devolucion_total: dt,
            evaluables,
            total: evaluables,
            pct: evaluables > 0 ? Math.round(((c + j + dt) / evaluables) * 1000) / 10 : 0,
          };
        })
        .filter(g => g.evaluables > 0)
        .sort((a, b) => b.pct - a.pct || b.evaluables - a.evaluables);
    }
    const conteoSel = (g: OTPorCampo) =>
      (segSelOT.has('pendientes') ? g.pendientes || 0 : 0)
      + (segSelOT.has('pendientesVencidas') ? g.pendientes_vencidas || 0 : 0)
      + (segSelOT.has('noAplica') ? g.no_aplica || 0 : 0);
    // Backend viejo: sin las claves de conteo no hay qué filtrar (queda como
    // estaba); con backend nuevo un período sin pendientes SÍ muestra el
    // aviso de vacío.
    const clavesNuevas = data.some(g => g.pendientes !== undefined || g.pendientes_vencidas !== undefined || g.no_aplica !== undefined);
    if (!clavesNuevas) return data;
    return data.filter(g => conteoSel(g) > 0).sort((a, b) => conteoSel(b) - conteoSel(a));
  };

  // (2026-12-19) Etiqueta del destinatario CLICABLE en el eje Y del «On Time
  // por destinatario»: con % 0 la barra no tiene ancho y con «—» (solo guías
  // en curso) no existe — el nombre es la única superficie estable para abrir
  // el modal de entregas. Mismo patrón (y MISMAS trampas de recharts) que
  // `tickSegmentoDia` del zoom de día: el texto va en payload.value, y es el
  // CENTRO de la fila; width/height llegan fusionados con los del EJE → el
  // alto de fila se deriva de height ÷ visibleTicksCount, acotado.
  const tickDestCampo = (props: any) => {
    const { x, y, width, height, visibleTicksCount, payload } = props;
    const clave = String(payload?.value ?? '');
    const etiqueta = clave.length > 26 ? `${clave.slice(0, 25)}…` : clave;
    const w = Math.min(Number(width) || 186, 186);
    const fila = (Number(height) || 24) / Math.max(1, Number(visibleTicksCount) || 1);
    const h = Math.min(28, Math.max(16, fila));
    return (
      <g
        className="DC-tickSegmento"
        onClick={() => abrirDestModal(clave)}
        role="button"
        tabIndex={0}
        aria-label={`Ver las entregas de ${etiqueta}`}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') abrirDestModal(clave); }}
      >
        <title>Ver las entregas de {etiqueta}</title>
        {/* hit area de toda la celda de la etiqueta (rect transparente ATRÁS,
            centrado en y — y es el CENTRO, no el tope) */}
        <rect x={Number(x) - w - 4} y={Number(y) - h / 2} width={w + 8} height={h} fill="transparent" />
        <text x={Number(x)} y={Number(y)} textAnchor="end" dominantBaseline="central">
          {etiqueta}
        </text>
      </g>
    );
  };

  // Gráfico de barras horizontales del OT por campo (una por grupo, % como
  // longitud y etiqueta; color por umbral). data llega ordenada por volumen.
  const graficoOTCampo = (titulo: string, data: OTPorCampo[], idCampo: string) => (
    <div className="IG-graficoContainer">
      {data.length > 0 ? (
        <>
          <div className="IG-graficoHeader">
            <div className="IG-graficoTituloWrap">
              <h2 className="IG-graficoTitulo">
                {titulo}
                <span className="IG-graficoBadge DC-badgeRango">{rangoFiltros}</span>
              </h2>
            </div>
          </div>
          {/* Subtítulo corto; la explicación completa viaja en el title (ⓘ). */}
          <p
            className="IG-graficoSub"
            title="% OT del período filtrado con las justificadas contando como cumplidas · todas las opciones · de la mayor a la menor cumplimiento"
          >
            De mayor a menor cumplimiento <span aria-hidden="true">ⓘ</span>
            {esMovil ? ' · toca una fila para su detalle' : ''}
            {idCampo === 'dest' ? (esMovil ? ' · «Entregas» abre el detalle' : ' · clic en una barra o en el nombre para ver sus entregas') : ''}
          </p>
          {/* Scroll INTERNO con altura acotada: las dos tarjetas quedan
              iguales y la página no crece con la lista completa. */}
          <div className="DC-otCampoScroll">
          {esMovil ? (
            <div className="DC-otCampoLista">
              {data.map(d => {
                const key = `${idCampo}|${d.clave}`;
                const abierta = filaCampoAbierta === key;
                return (
                  <button
                    type="button"
                    key={key}
                    className="DC-otCampoFila"
                    onClick={() => setFilaCampoAbierta(abierta ? null : key)}
                    aria-expanded={abierta}
                  >
                    <span className="DC-otCampoFilaTop">
                      <span className="DC-otCampoNombre" title={d.clave}>{d.clave}</span>
                      <span className="DC-otCampoPct" style={{ color: colorOTCampoTexto(d.pct) }}>
                        {pctCampoTxt(d.pct)}
                      </span>
                    </span>
                    {/* Pista 0-100 completa + barra proporcional (misma escala
                        que el eje del gráfico de escritorio). */}
                    <span className="DC-otCampoPista">
                      <span className="DC-otCampoBarra" style={{ width: `${Math.max(d.pct ?? 0, 1)}%`, background: colorOTCampo(d.pct) }} />
                    </span>
                    {abierta && (
                      <span className="DC-otCampoDetalle">
                        Cumplieron {formatearEntero(d.cumplieron)} · Cumplido con novedad {formatearEntero(d.con_novedad)} · No cumplieron {formatearEntero(d.no_cumplieron)}
                        {(d.pendientes || 0) > 0 && ` · Pendientes ${formatearEntero(d.pendientes!)}`}
                        {(d.pendientes_vencidas || 0) > 0 && ` · Vencidas ${formatearEntero(d.pendientes_vencidas!)}`}
                        {d.pct != null ? ` · ${formatearEntero(d.total)} guías (${formatearEntero(d.evaluables)} evaluables)` : ` · ${formatearEntero(d.total)} guías en curso`}
                        {idCampo === 'dest' && (
                          <span
                            role="button"
                            tabIndex={0}
                            className="DC-otCampoVerClientes"
                            onClick={e => { e.stopPropagation(); abrirDestModal(d.clave); }}
                            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); abrirDestModal(d.clave); } }}
                          >
                            📋 Ver entregas →
                          </span>
                        )}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
          // Escritorio: TODAS las opciones (scroll); filas más compactas cuando
          // la lista es larga para no estirar el gráfico innecesariamente.
          <div style={{ width: '100%', height: Math.max(220, data.length * (data.length > 60 ? 26 : 34) + 40) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} layout="vertical" margin={{ top: 8, right: 56, left: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  type="number"
                  domain={[0, 100]}
                  tickFormatter={(v: number) => `${v}%`}
                  tick={{ fontSize: 11 }}
                  allowDecimals={false}
                />
                <YAxis
                  type="category"
                  dataKey="clave"
                  width={190}
                  /* (2026-12-19) En destinatario la etiqueta es CLICABLE (abre
                      el modal de entregas): con % 0 o «—» no hay barra donde
                      tocar. Ciudad conserva el tick plano. */
                  tick={idCampo === 'dest' ? tickDestCampo : { fontSize: 11 }}
                  tickFormatter={idCampo === 'dest' ? undefined : (v: string) => (v.length > 26 ? `${v.slice(0, 25)}…` : v)}
                />
                <Tooltip content={tooltipOTCampo} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />
                <Bar
                  dataKey="pct"
                  name="% OT"
                  radius={[0, 4, 4, 0]}
                  className={idCampo === 'dest' ? 'DC-otCampoBarraClic' : undefined}
                  cursor={idCampo === 'dest' ? 'pointer' : undefined}
                  onClick={idCampo === 'dest' ? (d: any) => {
                    // (2026-12-18) Clic en una barra de destinatario → modal
                    // con sus clientes (recharts pasa la fila en d.payload).
                    const clave = d?.payload?.clave;
                    if (clave) abrirDestModal(String(clave));
                  } : undefined}
                  isAnimationActive={ANIM_BARRAS.isAnimationActive}
                  animationDuration={ANIM_BARRAS.animationDuration}
                  animationEasing={ANIM_BARRAS.animationEasing}
                >
                  {data.map(d => (
                    <Cell key={`${idCampo}-${d.clave}`} fill={colorOTCampo(d.pct)} />
                  ))}
                  <LabelList
                    dataKey="pct"
                    position="right"
                    offset={12}
                    formatter={(v: number | null) => (v == null ? '—' : `${v}%`)}
                    style={{ fill: '#0f1928', fontSize: 11, fontWeight: 700 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          )}
          </div>
        </>
      ) : (
        <div className="IG-sinDatos"><p>No hay guías evaluables para desagregar en el período</p></div>
      )}
    </div>
  );

  // (2026-12-18) Fábrica del tooltip del OT: el mismo cuerpo sirve al gráfico
  // por despacho (vistaOT) y al gemelo por fecha de promesa (vistaOTPromesa).
  // (2026-12-19) `campo` rotula la fecha del bucket (emisión/promesa).
  const hacerTooltipOT = (vista: 'mensual' | 'diaria', campo: 'emision' | 'promesa' = 'emision') => (props: any) => {
    if (!props.active || !props.payload || !props.payload.length) return null;
    const d = props.payload[0].payload as BucketOT;
    const fechaTxt = vista === 'diaria'
      ? format(parseISO(d.periodo), "d 'de' MMMM yyyy", { locale: es })
      : format(parseISO(d.periodo + '-01'), 'MMMM yyyy', { locale: es });
    const filtrando = segSelOT.size > 0;
    const selTotal = filtrando ? segActivosOT.reduce((a, s) => a + (d[s.clave] as number), 0) : 0;
    let pct: number | null;
    if (!filtrando) {
      pct = pctOT(d);
    } else {
      // % OT solo sobre los segmentos OT de la selección (cumplieron /
      // noCumplieron / conNovedad); si la selección no toca evaluables,
      // no se muestra (no aplica a lo que se está viendo).
      const c = segSelOT.has('cumplieron') ? d.cumplieron : 0;
      const n = segSelOT.has('noCumplieron') ? d.noCumplieron : 0;
      const ncc = segSelOT.has('noCumplieronCita') ? (d.noCumplieronCita || 0) : 0;
      const j = segSelOT.has('conNovedad') ? d.conNovedad : 0;
      const dt = segSelOT.has('devolucionTotal') ? (d.devolucionTotal || 0) : 0;
      const base = c + n + ncc + j + dt;
      pct = c + n + ncc > 0 ? Math.round(((c + j + dt) / base) * 1000) / 10 : null;
    }
    return (
      <div className="IG-tooltipSerie">
        <p className="IG-tooltipSerieFecha">{fechaTxt} <span style={{ color: '#8aa0b8' }}>({campo === 'promesa' ? 'promesa' : 'emisión'})</span></p>
        {segActivosOT.map(s => (d[s.clave] as number) > 0 ? (
          <p key={s.clave}>
            <span className="IG-tooltipEtapa" style={{ background: s.color }} />{s.etiqueta}: <b>{formatearEntero(d[s.clave] as number)}</b>
          </p>
        ) : null)}
        {filtrando ? (
          <p className="IG-tooltipSerieSub">
            Selección: {formatearEntero(selTotal)} de {formatearEntero(d.total)}{pct != null ? ` · ${pct.toFixed(1).replace('.', ',')}% OT` : ''}
          </p>
        ) : (
          <p className="IG-tooltipSerieSub">
            Evaluables: {formatearEntero(d.evaluables)} (con novedad cuentan como cumplidas){pct != null ? ` · ${pct.toFixed(1).replace('.', ',')}% OT` : ''} · Total: {formatearEntero(d.total)}
          </p>
        )}
      </div>
    );
  };
  const tooltipOT = hacerTooltipOT(vistaOT);
  const tooltipOTPromesa = hacerTooltipOT(vistaOT, 'promesa');

  // Datos visibles según la vista del gráfico. En vista diaria cada punto lleva
  // `ts` (ms de su fecha) para el eje de tiempo numérico, en orden ascendente.
  const dataCajas = useMemo<(SerieCajas & { ts?: number })[]>(
    () => vistaCajas === 'diaria'
      ? serieDiaria
          .map(d => ({ ...d, ts: parseISO(d.periodo).getTime() }))
          .sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0))
      : serieMensual,
    [vistaCajas, serieDiaria, serieMensual],
  );

  // Eje de tiempo estilo Excel (solo vista diaria): fila 1 = día del mes,
  // fila 2 = mes, fila 3 = año. Cada mes/año es una CELDA con bordes que
  // encierra exactamente los días que cubre (como la tabla dinámica de Excel:
  // se ve de un golpe qué días pertenecen a qué mes/año).
  const ejeDiario = useMemo(() => {
    const DIA = 86_400_000;
    const puntos = dataCajas.filter((d): d is SerieCajas & { ts: number } => d.ts !== undefined);
    if (vistaCajas !== 'diaria' || puntos.length === 0) return null;
    const minTs = puntos[0].ts;
    const maxTs = puntos[puntos.length - 1].ts;

    // Días continuos min→max; en rangos largos se salta de a `paso` para que
    // los números no se solapen (Excel también espacia las etiquetas al alejarse).
    const totalDias = Math.round((maxTs - minTs) / DIA) + 1;
    const paso = totalDias <= 62 ? 1 : Math.ceil(totalDias / 45);
    const ticksDias: number[] = [];
    for (let t = minTs; t <= maxTs; t += paso * DIA) ticksDias.push(t);

    // Celdas de mes (YYYY-MM): [inicio, fin] en ms. La celda va del primer día
    // del bloque hasta el inicio del siguiente mes (o el último día con datos
    // si es la última celda) — así encierra visualmente a sus días.
    const celdasMes: { clave: string; inicio: number; fin: number; nombre: string }[] = [];
    puntos.forEach(p => {
      const clave = p.periodo.slice(0, 7);
      const ult = celdasMes[celdasMes.length - 1];
      if (ult && ult.clave === clave) ult.fin = p.ts;
      else celdasMes.push({ clave, inicio: p.ts, fin: p.ts, nombre: format(p.ts, 'MMM', { locale: es }) });
    });

    // Celdas de año agrupando las de mes.
    const celdasAnio: { anio: string; inicio: number; fin: number }[] = [];
    celdasMes.forEach(c => {
      const anio = c.clave.slice(0, 4);
      const ult = celdasAnio[celdasAnio.length - 1];
      if (ult && ult.anio === anio) ult.fin = c.fin;
      else celdasAnio.push({ anio, inicio: c.inicio, fin: c.fin });
    });

    return {
      // Dominio degenerado (un solo día) se ensancha para que la escala exista.
      dominio: [minTs === maxTs ? minTs - DIA / 2 : minTs, minTs === maxTs ? maxTs + DIA / 2 : maxTs] as [number, number],
      ticksDias,
      celdasMes,
      celdasAnio,
      formatoDia: (v: number) => format(v, 'd'),
    };
  }, [vistaCajas, dataCajas]);

  // Media de cajas de los períodos visibles — referencia punteada y área
  // roja/azul según cada punto quede por encima/debajo de ella (vista diaria).
  // `corte` es la fracción [0..1] del bbox del área donde cae la media: el
  // gradiente corta el color exactamente ahí (arriba rojo, abajo azul).
  const mediaDiaria = useMemo(() => {
    if (dataCajas.length === 0) return null;
    const suma = dataCajas.reduce((acc, d) => acc + (d.cajas || 0), 0);
    const media = suma / dataCajas.length;
    const maxV = Math.max(...dataCajas.map(d => d.cajas || 0));
    const minV = Math.min(...dataCajas.map(d => d.cajas || 0));
    const corte = maxV > minV ? (maxV - media) / (maxV - minV) : 0.5;
    return { media, corte };
  }, [dataCajas]);

  // Proporción de días POR ENCIMA de la media (solo vista diaria, junto a la
  // línea de referencia): "45% días > media (14/31)".
  const diasSobreMedia = useMemo(() => {
    if (vistaCajas !== 'diaria' || !mediaDiaria || dataCajas.length === 0) return null;
    const total = dataCajas.length;
    const encima = dataCajas.filter(d => (d.cajas || 0) > mediaDiaria.media).length;
    return { total, encima, pct: Math.round((encima / total) * 100) };
  }, [vistaCajas, dataCajas, mediaDiaria]);

  const formatearEntero = (num: number): string =>
    new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 }).format(num || 0);
  // Pesos colombianos sin decimales (costo del vehículo en el detalle de uso).
  const formatearMoneda = (num: number): string =>
    new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(num || 0);
  const formatearEnteroCorto = (num: number): string => {
    const n = num || 0;
    if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(n % 1000 === 0 ? 0 : 1)}k`;
    return String(Math.round(n));
  };

  // Chip de estado del TMS: ENTREGADO → verde; el resto → ámbar. (2026-11-10:
  // ANULADA vuelve al catálogo de estados — su chip de ESTADO es ámbar, pero
  // el OT la muestra con chip morado «⊘ Anul.» porque auto-cumple como
  // «Con novedad».)
  const claseChipEstado = (estado: string) =>
    estado.toUpperCase() === 'ENTREGADO' ? 'DC-guiaChipEntregada' : 'DC-guiaChipProceso';

  // '2026-08-14' → '14-08-2026' (día primero, como lo lee el usuario). Solo
  // reformattea si calza exacto con ISO; fecha_cita puede traer basura y se
  // muestra tal cual.
  const formatearFecha = (v: string | null): string => {
    if (!v) return '—';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    return m ? `${m[3]}-${m[2]}-${m[1]}` : v;
  };

  // (2026-10-31) Fechas para los EXCEL: DD/MM/AAAA con barra (a pedido del
  // usuario; la tabla en pantalla conserva DD-MM-AAAA). Excel-ES la lee como
  // fecha nativa al abrir el archivo.
  const formatearFechaExcel = (v: string | null): string => {
    if (!v) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
    return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
  };

  // (2026-10-31) Etiqueta visible del cliente TMS — espejo de pg_grupos del
  // backend (la variante concatenada vieja viaja con servicio técnico).
  const ETIQUETA_CLIENTE_TMS: Record<string, string> = {
    'FRESENIUS KABI': 'Fresenius Kabi',
    'FK SERVICIO TECNICO': 'FK Servicio Técnico',
    'FRESENIUSKABISERVICIOTECNICO': 'FK Servicio Técnico',
  };
  const etiquetaClienteTMS = (f: FilaGuia) =>
    ETIQUETA_CLIENTE_TMS[f.nombre_cliente ?? ''] ?? f.nombre_cliente ?? '';

  // Fila de guía → objeto plano para Excel (compartido por el export del
  // informe y el del detalle del día). Fechas ya en DD-MM-AAAA. «F. Conteo OT»
  // = el criterio EXACTO con el que bucketa el gráfico On Time (FECHA DE
  // EMISIÓN, desde 2026-10-29) — filtrando el Excel por esta columna se
  // replica la altura de las barras.
  // (2026-12-23) En los Excel el origen TARIFA se rotula «LEAD TIME» a pedido
  // del área: la promesa armada con los días de la tabla de tiempos es el
  // lead time del destino — «tarifa» no es el nombre del concepto.
  const origenPromesaTxt = (o?: string | null): string =>
    o === 'TARIFA' ? 'LEAD TIME' : (o ?? '');

  const filaGuiaAExport = (f: FilaGuia) => ({
    'Cliente': etiquetaClienteTMS(f),
    'Guía': f.guia,
    'Planilla': f.planilla ?? '',
    'Destino': f.ciudad_destino ?? '',
    'Destinatario': f.destinatario ?? '',
    'Servicio': f.servicio ?? '',
    'Piezas': f.piezas ?? '',
    'Kilos': f.kilos ?? '',
    'Estado': f.estado ?? '',
    'Novedad TMS': f.novedad_tms ?? '',
    'Estado Crudo': f.estado_crudo && !f.estado ? f.estado_crudo : '',
    'F. Conteo OT': formatearFechaExcel(f.fecha_emision),
    'F. Emisión': f.fecha_emision ? formatearFechaExcel(f.fecha_emision) : '',
    'F. Entrega': f.fecha_entrega ? formatearFechaExcel(f.fecha_entrega) : '',
    'F. Promesa': f.fecha_promesa ? formatearFechaExcel(f.fecha_promesa) : '',
    'Origen Promesa': origenPromesaTxt(f.origen_promesa),
    'Días Hábiles': f.dias_habiles ?? '',
    'OT': f.ot ?? '',
    'F. Digitalización': f.fecha_digitalizacion ? formatearFechaExcel(f.fecha_digitalizacion) : '',
    // (2026-11-25) La cita que SE usó para juzgar (manual o agendada), no la
    // del TMS: con origen CITA la del TMS puede venir vacía o divergir.
    'F. Cita': (f.fecha_cita_usada || f.fecha_cita)
      ? formatearFechaExcel(f.fecha_cita_usada || f.fecha_cita)
      : '',
    'Causal (justificada)': f.novedad?.causal ?? '',
    'Justificación': f.novedad?.justificacion ?? '',
    'Registrada por': f.novedad ? (f.novedad.nombre || f.novedad.usuario || '') : '',
  });

  // (2026-10-31) Fila para la hoja «Guías» del export del gráfico On Time y la
  // hoja «Detalle» del modal de día: orden de lectura profesional — la guía,
  // CUÁNDO se emitió, cuándo se entregó, cuál era la promesa, cuántos días de
  // diferencia hubo y si cumplió; después el estado/segmento y el contexto.
  // - «Días vs Promesa» = referencia − fecha juzgada en calendario. La
  //   referencia es la ENTREGA; si aún no se entrega, HOY (regla del Excel:
  //   en curso cuenta como cumple mientras no venza). La fecha juzgada es la
  //   cita si origen CITA, si no la promesa. Negativo = antes; 0 = justo.
  // - «Cumplió»: SÍ/NO en texto; para guías en curso se marca el estado.
  const diasVsPromesa = (f: FilaGuia): number | '' => {
    // Parseo seguro: ISO 'YYYY-MM-DD' o D/M/YYYY (la cita cruda del TMS —
    // new Date('5/9/2026') la leería al revés como mes/día).
    const parseFecha = (t?: string | null): number | null => {
      if (!t) return null;
      const s = String(t).slice(0, 10).trim();
      const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3]).getTime();
      const dm = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
      if (dm) return new Date(+dm[3], +dm[2] - 1, +dm[1]).getTime();
      return null;
    };
    // (2026-11-25) Con origen CITA se resta la cita CON LA QUE SE JUZGÓ
    // (fecha_cita_usada) — la del TMS puede divergir de la usada.
    const juzgada = parseFecha(f.origen_promesa === 'CITA' ? (f.fecha_cita_usada || f.fecha_cita || f.fecha_promesa) : f.fecha_promesa);
    const ref = f.fecha_entrega ? parseFecha(f.fecha_entrega) : Date.now();
    if (juzgada == null || ref == null) return '';
    const d = Math.round((ref - juzgada) / 86400000);
    return Number.isFinite(d) ? d : '';
  };
  const filaOTExcel = (f: FilaGuia) => {
    const base = filaGuiaAExport(f);
    const seg = segmentosOTVista.find(s => s.clave === segmentoDeFila(f));
    // (2026-11-10) En curso = segmento Pendientes: fuera del % OT; sin «Días
    // vs Promesa» (no hay entrega con qué comparar).
    let cumplio = '';
    if (f.anulada || f.estado === 'ANULADA') cumplio = 'SÍ (anulada)';
    else if (f.devolucion_total) cumplio = 'SÍ (devolución total)';
    else if (f.ot_pendiente) cumplio = f.ot_pendiente_vencida ? 'PENDIENTE (VENCIDA)' : 'PENDIENTE';
    else if (f.ot === 1) cumplio = f.no_cumplio_cita ? 'SÍ (fuera de tiempo: llegó tras la franja, cumple por día)' : 'SÍ';
    else if (f.ot === 0) cumplio = 'NO';
    // (2026-12-18) El veredicto ÁCIDO SIEMPRE viaja (tarifa + franja
    // estricta) — el Excel muestra los DOS OT.
    let cumplioAcido = '';
    if (f.anulada || f.estado === 'ANULADA') cumplioAcido = 'SÍ (anulada)';
    else if (f.devolucion_total) cumplioAcido = 'SÍ (devolución total)';
    else if (f.ot_pendiente) cumplioAcido = f.ot_acido_vencida ? 'PENDIENTE (VENCIDA)' : 'PENDIENTE';
    else if (f.no_cumplio_cita) cumplioAcido = 'NO (fuera de tiempo)';
    else if (f.ot_acido === 1) cumplioAcido = 'SÍ';
    else if (f.ot_acido === 0) cumplioAcido = 'NO';
    else cumplioAcido = '— (No aplica)';
    return {
      'Cliente': base['Cliente'],
      'Guía': base['Guía'],
      'Tipo Servicio': f.tipo_servicio ?? '',
      'F. Emisión': base['F. Emisión'],
      'F. Entrega': base['F. Entrega'],
      // (2026-12-18) Hora de llegada del vehículo junto a la fecha de entrega
      // (columna « Hora  Llegada » del informe TMS).
      'Hora llegada': f.hora_llegada ?? '',
      'F. Promesa': base['F. Promesa'],
      'Origen Promesa': base['Origen Promesa'],
      'Franja cita': f.franja_cita ?? '',
      'Días vs Promesa': f.ot_pendiente ? '' : diasVsPromesa(f),
      // (2026-12-18) Días ORIGINALES del destino/tipo con que se armó la
      // fecha de promesa — informativo: cuando gana la CITA la promesa se
      // sobreescribe pero este valor conserva los días base del destino.
      // (2026-12-18, tarde) Renombrada «Lead time» a pedido del área.
      'Lead time': f.dias_promesa ?? '',
      'Días Hábiles': base['Días Hábiles'],
      'Cumplió': cumplio,
      // (2026-12-18) El ácido SIEMPRE al lado del ajustado — el Excel muestra
      // los DOS OT (juicio contra la promesa de tarifa, sin cita).
      'Cumplió (ácido)': cumplioAcido,
      'F. Promesa tarifa': f.fecha_promesa_tarifa
        ? formatearFechaExcel(f.fecha_promesa_tarifa)
        : '',
      'Estado': base['Estado'],
      'Resultado': seg?.etiqueta ?? '',
      'Novedad TMS': base['Novedad TMS'],
      'Destino': base['Destino'],
      'Destinatario': base['Destinatario'],
      'Planilla': base['Planilla'],
      'Servicio': base['Servicio'],
      'Piezas': base['Piezas'],
      'Kilos': base['Kilos'],
      // (2026-12-18, regla del área) Los Excel del OT van SIN «F. Cita»: la
      // cita con la que se juzgó ya se refleja en «F. Promesa» (origen CITA)
      // y la franja va en «Franja cita». filaGuiaAExport (informe general)
      // la conserva.
      'F. Digitalización': base['F. Digitalización'],
      'Causal (justificada)': base['Causal (justificada)'],
      'Justificación': base['Justificación'],
      'Registrada por': base['Registrada por'],
    };
  };

  // Export Excel (.xlsx) del informe — SheetJS, mismo patrón que el Export de
  // Tarifas. Exporta el RANGO COMPLETO del alcance visible (período o
  // trazabilidad activa), no solo las filas cargadas en pantalla: fetch
  // PAGINADO a /guias/filas hasta el total (2026-12-23: un año Kabi ya supera
  // los 30k del límite de export del backend). Fechas ya en
  // DD-MM-AAAA (formatearFecha) para que Excel-ES las lea.
  const exportarGuiasExcel = async () => {
    track('export_excel', { origen: 'guias' });
    setCargandoMasGuias(true);
    try {
      const extra = new URLSearchParams();
      if (trazaActiva) extra.set('q', trazaActiva);
      const filas = await obtenerFilasGuiasTodas(extra);
      const datos = filas.map(filaGuiaAExport);

      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(datos);
      ws['!cols'] = [
        { wch: 19 }, { wch: 13 }, { wch: 10 }, { wch: 18 }, { wch: 26 }, { wch: 12 },
        { wch: 8 }, { wch: 9 }, { wch: 16 }, { wch: 24 }, { wch: 14 },
        { wch: 12 }, { wch: 12 }, { wch: 12 },
        { wch: 12 }, { wch: 14 }, { wch: 10 }, { wch: 6 }, { wch: 14 }, { wch: 12 },
        { wch: 20 }, { wch: 40 }, { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, 'Guías TMS');
      XLSX.writeFile(wb, `guias_tms_${clienteId}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error al exportar');
    } finally {
      setCargandoMasGuias(false);
    }
  };

  // Segmento OT de una fila de guía — ESPEJO del _serie_ot del backend (mismo
  // orden de prioridad: novedad > pendiente > ot) para filtrar el Excel del OT
  // por el filtro de leyenda activo y para el detalle del día.
  // (2026-10-31) Segmento de VEREDICTO (lógica del Excel real): novedad (TMS
  // o justificada manual) auto-cumple. (2026-11-10) Las guías EN CURSO (sin
  // fecha de entrega) van a pendientes/pendientesVencidas — fuera del % OT.
  const segmentoDeFila = (f: FilaGuia): string => {
    // (2026-12-18) Con el modo global «OT ácido» activo, el segmento se lee
    // del veredicto ÁCIDO (antes del ajuste de la cita): mismo orden de
    // prioridad. La franja NO participa en ningún modo (informativa). Así el modal de
    // detalle, el de destinatario y los filtros de leyenda del export
    // clasifican con el MISMO criterio que los gráficos visibles.
    const acido = otAcido;
    // (2026-12-18) «Devolución total»: estado propio (antes dentro de «Con
    // novedad») — sigue contando como cumplida.
    if (f.devolucion_total) return 'devolucionTotal';
    if (f.novedad || f.cumple_novedad) return 'conNovedad';
    if (f.ot_pendiente) return (acido ? f.ot_acido_vencida : f.ot_pendiente_vencida) ? 'pendientesVencidas' : 'pendientes';
    // (2026-12-18) «No cumplieron cita» SOLO en el ácido: la franja
    // incumplida es incumplimiento evaluable ahí; el ajustado mide por día.
    if (acido && f.no_cumplio_cita) return 'noCumplieronCita';
    const veredicto = acido ? f.ot_acido : f.ot;
    if (veredicto === 1) return 'cumplieron';
    if (veredicto === 0) return 'noCumplieron';
    return 'noAplica';
  };

  // (2026-12-18) Chip de veredicto OT de una fila — compartido por el modal del
  // detalle del día, la tabla del informe interno y el modal de destinatario
  // (misma prioridad que segmentoDeFila, evita triplicar el if/else).
  const chipOTFila = (f: FilaGuia) => {
    if (f.anulada || f.estado === 'ANULADA')
      return <span className="DC-guiaChip DC-guiaChipJustificada" title="Guía anulada — cuenta como novedad que cumple (segmento «Cumplido con novedad»)">⊘ Anul.</span>;
    if (f.devolucion_total)
      return <span className="DC-guiaChip DC-guiaChipJustificada" title="Devolución total: la carga volvió completa al remitente — cuenta como novedad que cumple (segmento «Cumplido con novedad»)">↩ Dev.Tot.</span>;
    if (f.ot_pendiente)
      return <span
        className={`DC-guiaChip ${f.ot_pendiente_vencida ? 'DC-guiaChipOTPendVenc' : 'DC-guiaChipOTPend'}`}
        title={f.ot_pendiente_vencida
          ? 'En curso: ya pasó su cita/promesa sin entrega — Pendiente vencida, no cuenta en el % OT'
          : 'En curso sin fecha de entrega — Pendiente, no cuenta en el % OT'}
      >🕒 {f.ot_pendiente_vencida ? 'Venc.' : 'Pend.'}</span>;
    if (f.no_cumplio_cita && (f.ot === 1 || otAcido))
      // (2026-12-18) AJUSTADO: llegó tras el cierre de la franja pero mide
      // POR DÍA → cumple (informativo). ÁCIDO: la franja incumplida ES
      // incumplimiento evaluable → ✗ 0.
      return otAcido
        ? <span className="DC-guiaChip DC-guiaChipOTNoCita" title={`Llegó ${f.hora_llegada || '—'}, tras el cierre de la franja ${f.franja_cita || ''} — incumplimiento en OT ácido`}>⏰ ✗ 0 fuera de tiempo</span>
        : <span className="DC-guiaChip DC-guiaChipOTNoCita" title={`Llegó ${f.hora_llegada || '—'}, tras el cierre de la franja ${f.franja_cita || ''} — CUMPLE: el OT ajustado mide por día (la franja es informativa)`}>⏰ ✓ 1 fuera de tiempo</span>;
    if (f.ot === null) return <>—</>;
    return <span className={`DC-guiaChip ${f.ot === 1 ? 'DC-guiaChipOTSi' : 'DC-guiaChipOTNo'}`}>{f.ot === 1 ? '✓ 1' : '✗ 0'}</span>;
  };

  // ── Detalle del día (2026-10-30) ──
  // Clic en una barra-segmento del gráfico de día → tabla con las guías de
  // ese día + segmento (para leerlas) + export Excel. La base del día se
  // consulta UNA vez por día (cache `diaCacheOT`: fetch del período completo
  // y recorte client-side por fecha_emisión) y el recorte por segmento es
  // local. Clic en la barra activa cierra el detalle.
  const [detalleSegOT, setDetalleSegOT] = useState<string | null>(null);
  const [filasDiaOT, setFilasDiaOT] = useState<FilaGuia[]>([]);
  const [diaCacheOT, setDiaCacheOT] = useState<string | null>(null);
  const [cargandoDetalleOT, setCargandoDetalleOT] = useState(false);
  // (2026-12-18) Día al que pertenece el detalle ABIERTO: distingue «cambió el
  // día → cierra el modal» de «se abrió directo para el día que acaba de
  // llegar» (el useEffect de [diaOT] ya no puede cerrar este último).
  const [diaDetalleOT, setDiaDetalleOT] = useState<string | null>(null);

  const filasDetalleDia = useMemo(
    () => (detalleSegOT ? filasDiaOT.filter(f => segmentoDeFila(f) === detalleSegOT) : []),
    [detalleSegOT, filasDiaOT]
  );

  const abrirDetalleSegmento = async (etiqueta: string, diaExplicito?: string, campo?: 'emision' | 'promesa') => {
    // (2026-12-18) `diaExplicito`: apertura DIRECTA desde el clic en un
    // segmento de la vista diaria — setDiaOT todavía no se refleja en el
    // estado al momento de este handler (stale), así que el día viaja explícito.
    // (2026-12-19) `campo`: origen del día (emisión o promesa) — decide contra
    // qué fecha se filtran las filas del modal; sin él usa el origen vigente.
    const dia = diaExplicito ?? diaOT;
    const campoEf = campo ?? diaCampoOT;
    const seg = segmentosOTVista.find(s => s.etiqueta === etiqueta);
    if (!seg || !dia) return;
    const clave = seg.clave as string;
    setDetalleSegOT(prev => (prev === clave ? null : clave)); // toggle al clicar la activa
    setDiaDetalleOT(dia);
    const claveCache = `${dia}|${campoEf}`;
    if (diaCacheOT === claveCache) return;
    setCargandoDetalleOT(true);
    try {
      const filas = await obtenerFilasGuiasTodas();
      setFilasDiaOT(filas.filter(f => (
        campoEf === 'promesa'
          ? (f.fecha_promesa || '') === dia
          : (f.fecha_emision || '').startsWith(dia)
      )));
      setDiaCacheOT(claveCache);
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error al cargar el detalle del día');
      setDetalleSegOT(null);
    } finally {
      setCargandoDetalleOT(false);
    }
  };

  // ── Modal «clientes del destinatario» (2026-12-18) ──
  // Clic en una barra de «On Time por destinatario» → modal con las barras de
  // los CLIENTES asociados a ese destinatario (Kabi vs FK Servicio Técnico)
  // dentro de los filtros vigentes (incluido el zoom de día); clic en un
  // cliente → tabla con SUS entregas. La base se consulta UNA vez por firma de
  // filtros (patrón de diaCacheOT: /guias/filas PAGINADO hasta el total +
  // recorte y agregación client-side con segmentoDeFila — mismo criterio del
  // % OT).
  const [destModal, setDestModal] = useState<string | null>(null);
  const [destModalCliente, setDestModalCliente] = useState<string | null>(null);
  const [filasDestModal, setFilasDestModal] = useState<FilaGuia[]>([]);
  const [destModalFirma, setDestModalFirma] = useState<string | null>(null);
  const [cargandoDestModal, setCargandoDestModal] = useState(false);

  // (2026-12-18) El modal abre DIRECTO en la TABLA de entregas del
  // destinatario (pedido del área: sin paso intermedio); el desglose «Por
  // cliente» queda como vista opcional dentro del modal.
  const [destModalVista, setDestModalVista] = useState<'tabla' | 'clientes'>('tabla');

  const abrirDestModal = async (destinatario: string) => {
    setDestModal(destinatario);
    setDestModalCliente(null);
    setDestModalVista('tabla');
    const firma = `${firmaFiltrosGuias()}|${diaOT ?? ''}|${diaCampoOT}`;
    if (destModalFirma === firma && filasDestModal.length > 0) return; // cache fresca
    setCargandoDestModal(true);
    try {
      const filas = await obtenerFilasGuiasTodas();
      let base = filas.filter(f => (f.destinatario || '') === destinatario);
      if (diaOT) {
        base = base.filter(f => (
          diaCampoOT === 'promesa'
            ? (f.fecha_promesa || '') === diaOT
            : (f.fecha_emision || '').startsWith(diaOT)
        ));
      }
      setFilasDestModal(base);
      setDestModalFirma(firma);
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error al cargar las entregas del destinatario');
      setDestModal(null);
    } finally {
      setCargandoDestModal(false);
    }
  };

  const cerrarDestModal = () => {
    setDestModal(null);
    setDestModalCliente(null);
  };

  // Nivel 1: una barra por cliente TMS del destinatario (mismos conteos del
  // % OT: justificadas/novedad cuentan como cumplidas, fuera de franja resta).
  type ClienteDest = {
    cliente: string;
    cumplieron: number;
    noCumplieron: number;
    noCumplieronCita: number;
    conNovedad: number;
    devolucionTotal: number;
    evaluables: number;
    total: number;
    pct: number;
  };
  // (2026-12-18) Filas visibles del destinatario: la leyenda-filtro del OT
  // también acota el desglose (mismo criterio de ciudad/destinatario). Nivel 1,
  // nivel 2 y el Excel del modal derivan TODOS de esta base.
  const filasDestModalVis = useMemo(
    () => (segSelOT.size > 0
      ? filasDestModal.filter(f => segSelOT.has(segmentoDeFila(f)))
      : filasDestModal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filasDestModal, segSelOT]
  );
  const clientesDestModal = useMemo<ClienteDest[]>(() => {
    if (!destModal) return [];
    const m = new Map<string, ClienteDest>();
    for (const f of filasDestModalVis) {
      const cliente = etiquetaClienteTMS(f) || '(Sin cliente)';
      const g = m.get(cliente) || {
        cliente, cumplieron: 0, noCumplieron: 0, noCumplieronCita: 0,
        conNovedad: 0, devolucionTotal: 0, evaluables: 0, total: 0, pct: 0,
      };
      g.total += 1;
      const seg = segmentoDeFila(f);
      if (seg === 'cumplieron') g.cumplieron += 1;
      else if (seg === 'noCumplieron') g.noCumplieron += 1;
      else if (seg === 'noCumplieronCita') g.noCumplieronCita += 1;
      else if (seg === 'conNovedad') g.conNovedad += 1;
      else if (seg === 'devolucionTotal') g.devolucionTotal += 1;
      m.set(cliente, g);
    }
    return [...m.values()].map(g => {
      const evaluables = g.cumplieron + g.noCumplieron + g.noCumplieronCita + g.conNovedad + g.devolucionTotal;
      return {
        ...g,
        evaluables,
        pct: evaluables > 0 ? Math.round(((g.cumplieron + g.conNovedad + g.devolucionTotal) / evaluables) * 1000) / 10 : 0,
      };
    }).sort((a, b) => b.evaluables - a.evaluables);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destModal, filasDestModalVis]);

  // Nivel 2: entregas del cliente elegido dentro del destinatario.
  const filasDestModalCliente = useMemo(
    () => (destModalCliente
      ? filasDestModalVis.filter(f => (etiquetaClienteTMS(f) || '(Sin cliente)') === destModalCliente)
      : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [destModalCliente, filasDestModalVis]
  );

  // Excel del modal: nivel 1 = resumen por cliente; nivel 2 = las entregas del
  // cliente (misma fila analizadora del detalle del día).
  // Filas visibles en la vista TABLA del modal (todas las del destinatario o
  // solo las del cliente elegido desde «Por cliente»).
  const filasTablaDestModal = destModalCliente ? filasDestModalCliente : filasDestModalVis;

  const exportarDestModal = async () => {
    if (!destModal) return;
    track('export_excel', { origen: 'destinatario' });
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const slug = destModal.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    // Vista tabla → las entregas visibles (todas o del cliente elegido);
    // vista «Por cliente» → resumen por cliente. Ambas respetan la
    // leyenda-filtro y el modo OT vía filasDestModalVis/segmentoDeFila.
    if (destModalVista === 'tabla') {
      const ws = XLSX.utils.json_to_sheet(filasTablaDestModal.map(filaOTExcel));
      ws['!cols'] = [
        { wch: 19 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 },
        { wch: 15 }, { wch: 12 }, { wch: 8 }, { wch: 16 }, { wch: 16 }, { wch: 20 },
        { wch: 20 }, { wch: 18 }, { wch: 26 }, { wch: 10 }, { wch: 12 },
        { wch: 8 }, { wch: 9 }, { wch: 12 }, { wch: 14 }, { wch: 20 },
        { wch: 40 }, { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, ws, 'Entregas');
      XLSX.writeFile(wb, `destinatario_${slug}${destModalCliente ? `_${destModalCliente.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}` : ''}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
    } else {
      const ws = XLSX.utils.json_to_sheet(clientesDestModal.map(g => ({
        'Destinatario': destModal,
        'Cliente': g.cliente,
        'Cumplieron': g.cumplieron,
        'No cumplieron': g.noCumplieron,
        'No cumplieron cita': g.noCumplieronCita,
        'Cumplido con novedad': g.conNovedad,
        'Devolución total': g.devolucionTotal,
        'Evaluables': g.evaluables,
        'Total guías': g.total,
        '% OT': g.pct,
      })));
      ws['!cols'] = [{ wch: 30 }, { wch: 22 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 12 }, { wch: 15 }, { wch: 11 }, { wch: 12 }, { wch: 8 }];
      XLSX.utils.book_append_sheet(wb, ws, 'Clientes');
      XLSX.writeFile(wb, `destinatario_${slug}_por-cliente_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
    }
  };

  // (2026-11-10) Tick del eje Y del zoom de día: la ETIQUETA del segmento
  // («Con novedad», «Pendientes»…) también abre el detalle — con pocas guías
  // la barra queda muy angosta para darle clic, pero la etiqueta siempre está
  // completa. Mismo toggle que la barra (clic en la activa cierra).
  // ⚠️ Trampas de recharts (corregidas al vuelo el mismo día): el texto va en
  // `payload.value` (NO en `props.value`), y `x`/`y` son el punto de ANCLAJE
  // del texto (y = CENTRO de la fila, como el render por defecto con
  // verticalAnchor="middle") — sumarle height/2 lo corre media fila hacia
  // abajo y la etiqueta queda "al lado de la otra barra".
  // ⚠️ (fix 2026-11-10, mismo día por la tarde) `width`/`height` del tick NO
  // son de la FILA: recharts fusiona los props del EJE completo con los del
  // tick (height ≈ 296px = todo el chart). Con `h = height` el rect de hit de
  // CADA etiqueta cubría la columna entera y el del ÚLTIMO tick (la fila de
  // arriba) se pintaba encima: tocar «Cumplieron» disparaba «Con novedad».
  // Alto de fila = alto del eje ÷ ticks visibles (`visibleTicksCount`, que
  // recharts SÍ pasa), acotado 18..28 para no invadir la fila vecina.
  // (2026-12-19) Factory del tick: el zoom de día existe en los DOS gráficos
  // gemelos — el campo (emisión/promesa) decide contra qué fecha filtra el
  // modal que abre la etiqueta.
  const hacerTickSegmentoDia = (campo: 'emision' | 'promesa') => (props: any) => {
    const { x, y, width, height, visibleTicksCount, payload } = props;
    const etiqueta = String(payload?.value ?? '');
    const w = Number(width) || 110;
    const fila = (Number(height) || 24) / Math.max(1, Number(visibleTicksCount) || 1);
    const h = Math.min(28, Math.max(18, fila));
    return (
      <g
        className="DC-tickSegmento"
        onClick={() => abrirDetalleSegmento(etiqueta, undefined, campo)}
        role="button"
        tabIndex={0}
        aria-label={`Ver las guías de ${etiqueta}`}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') abrirDetalleSegmento(etiqueta, undefined, campo); }}
      >
        <title>Ver las guías de {etiqueta}</title>
        {/* hit area de toda la celda de la etiqueta (rect transparente ATRÁS,
            centrado en y — y es el CENTRO, no el tope) */}
        <rect x={Number(x) - w - 4} y={Number(y) - h / 2} width={w + 8} height={h} fill="transparent" />
        <text x={Number(x)} y={Number(y)} textAnchor="end" dominantBaseline="central">
          {etiqueta}
        </text>
      </g>
    );
  };
  const tickSegmentoDia = hacerTickSegmentoDia('emision');
  const tickSegmentoDiaPromesa = hacerTickSegmentoDia('promesa');

  const exportarDetalleDia = async () => {
    const seg = segmentosOTVista.find(s => s.clave === detalleSegOT);
    if (!seg || !filasDetalleDia.length) return;
    // (2026-10-31) Misma fila analizadora que la hoja «Guías» del export OT:
    // cálculo del OT adelante (emisión → promesa y su origen → entrega →
    // veredicto) + estado y, si la tiene, la justificación al final.
    const datos = filasDetalleDia.map(filaOTExcel);
    const XLSX = await import('xlsx');
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(datos);
    ws['!cols'] = [
      { wch: 19 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 },
      { wch: 15 }, { wch: 12 }, { wch: 8 }, { wch: 16 }, { wch: 16 }, { wch: 20 },
      { wch: 20 }, { wch: 18 }, { wch: 26 }, { wch: 10 }, { wch: 12 },
      { wch: 8 }, { wch: 9 }, { wch: 12 }, { wch: 14 }, { wch: 20 },
      { wch: 40 }, { wch: 18 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, 'Detalle');
    XLSX.writeFile(wb, `detalle_ot_${clienteId}_${diaOT}_${seg.etiqueta.toLowerCase().replace(/[^a-z0-9]+/g, '-')}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
  };

  // Cambiar de día / salir del zoom o re-filtrar cierra el detalle y anula la
  // cache (la base consultada corresponde al filtro vigente). El detalle vive
  // en un MODAL: Escape también lo cierra.
  useEffect(() => {
    if (!detalleSegOT) return;
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetalleSegOT(null); };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
  }, [detalleSegOT]);
  // (2026-12-18) El modal del detalle se cierra cuando el DÍA cambia — salvo
  // cuando se abrió DIRECTO para el día que acaba de llegar (clic en segmento
  // de la vista diaria): diaOT y diaDetalleOT cambian juntos y son iguales.
  // (Reemplaza al viejo `useEffect([diaOT]) → cerrar` incondicional, que
  // mataba la apertura directa.)
  useEffect(() => {
    if (detalleSegOT && diaDetalleOT && diaDetalleOT !== diaOT) {
      setDetalleSegOT(null);
      setDiaDetalleOT(null);
    }
  }, [diaOT, diaCampoOT, detalleSegOT, diaDetalleOT]);
  useEffect(() => { setDetalleSegOT(null); setDiaCacheOT(null); setFilasDiaOT([]); }, [filtrosAplicados, grupoAplicado]);
  // (2026-12-18) Igual para el modal de clientes del destinatario: Escape lo
  // cierra y cambiar el día o los filtros también (la base corresponde al
  // filtro vigente; la firma de la cache evita servir datos viejos).
  useEffect(() => {
    if (!destModal) return;
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrarDestModal(); };
    window.addEventListener('keydown', fn);
    return () => window.removeEventListener('keydown', fn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destModal]);
  useEffect(() => { cerrarDestModal(); }, [diaOT, diaCampoOT]);
  useEffect(() => { cerrarDestModal(); setDestModalFirma(null); setFilasDestModal([]); }, [filtrosAplicados, grupoAplicado]);
  useEffect(() => { cerrarDestModal(); }, [destAplicado, tipoServAplicado, trazaActiva]);

  // Export Excel (.xlsx) del gráfico «On Time por período»: 2 hojas —
  // ① «On Time»: la serie de la VISTA ACTIVA con el % OT por período;
  // ② «Guías»: la base del ALCANCE VISIBLE. (2026-10-30) El export respeta
  // TODO lo filtrado en pantalla: año/mes/grupo (viajan en el fetch), el ZOOM
  // DE DÍA (si hay un día en el breadcrumb, solo ese día) y el FILTRO DE
  // LEYENDA (solo los segmentos seleccionados — columnas de la hoja ① y filas
  // de la ②). Sin trazabilidad: el gráfico siempre es del período.
  const exportarOTExcel = async () => {
    if (exportandoOT) return;
    track('export_excel', { origen: 'ot' });
    setExportandoOT(true);
    try {
      const diaZoom = diaOT && bucketDiaOT ? diaOT : null;
      const filtrandoSeg = segSelOT.size > 0;

      // Conteo de un bucket RESTRINGIDO a la selección de leyenda (sin
      // selección = valores completos) — misma regla de % OT del tooltip.
      const resumenSel = (b: BucketOT) => {
        const sel = (clave: string) =>
          !filtrandoSeg || segSelOT.has(clave) ? (b[clave as keyof BucketOT] as number) : 0;
        const c = sel('cumplieron'), n = sel('noCumplieron'), ncc = sel('noCumplieronCita'), j = sel('conNovedad'), dt = sel('devolucionTotal');
        const evaluables = c + n + ncc + j + dt;
        return {
          sel,
          evaluables,
          total: segmentosOTVista.reduce((a, s) => a + sel(s.clave as string), 0),
          pct: c + n + ncc > 0 ? Math.round(((c + j + dt) / evaluables) * 1000) / 10 : null,
        };
      };

      // ① Hoja «On Time»: filas de la vista activa (día en zoom → UNA fila).
      // (2026-12-18) Los DOS % viajan siempre: el del MODO activo en «% OT»
      // (segmentos de esa serie) y el del otro modo en su columna gemela —
      // el área pidió ver ajustado y ácido lado a lado.
      const bucketsHoja: BucketOT[] = diaOT && bucketDiaOT ? [bucketDiaOT] : dataOT;
      const otraSerie = otAcido
        ? (vistaOT === 'mensual' ? serieOTMensual : serieOTDiaria)
        : (vistaOT === 'mensual' ? serieOTMensualAcida : serieOTDiariaAcida);
      const hojaOT = bucketsHoja.map(b => {
        const r = resumenSel(b);
        const fila: Record<string, string | number> = { 'Período': b.periodo };
        for (const s of segActivosOT) fila[s.etiqueta] = r.sel(s.clave as string);
        fila['Evaluables'] = r.evaluables;
        fila['Total'] = r.total;
        fila['% OT'] = r.pct ?? '';
        fila[otAcido ? '% OT ajustado' : '% OT ácido'] = pctOT(
          otraSerie.find(x => x.periodo === b.periodo) ?? { cumplieron: 0, conNovedad: 0, evaluables: 0 }
        ) ?? '';
        return fila;
      });

      // ② Hoja «Guías»: base del filtro vigente, recortada al día del zoom y
      // a los segmentos de la leyenda (client-side: la API no conoce día ni
      // segmentos). Lleva ADELANTE el detalle del cálculo del OT (filaOTExcel).
      const filas = await obtenerFilasGuiasTodas();
      let filasHoja = filas;
      // (2026-12-19) El día del zoom puede ser de EMISIÓN o de PROMESA (el
      // gemelo también tiene zoom): el recorte sigue el origen del día.
      if (diaZoom) {
        filasHoja = filasHoja.filter(f => (
          diaCampoOT === 'promesa'
            ? (f.fecha_promesa || '') === diaZoom
            : (f.fecha_emision || '').startsWith(diaZoom)
        ));
      }
      if (filtrandoSeg) filasHoja = filasHoja.filter(f => segSelOT.has(segmentoDeFila(f)));
      // (2026-12-18, pedido del área) filaOTExcel ya viaja SIN «F. Cita» en
      // TODOS los Excel del OT (gráfico, detalle del día y destinatario) —
      // la cita juzgada se refleja en «F. Promesa» (origen CITA) y la franja
      // en «Franja cita». El informe general (filaGuiaAExport) la conserva.
      const hojaGuias = filasHoja.map(filaOTExcel);

      const XLSX = await import('xlsx');
      const wb = XLSX.utils.book_new();
      const wsOT = XLSX.utils.json_to_sheet(hojaOT);
      wsOT['!cols'] = [{ wch: 12 }, ...segActivosOT.map(() => ({ wch: 13 })), { wch: 11 }, { wch: 8 }, { wch: 7 }];
      XLSX.utils.book_append_sheet(wb, wsOT, 'On Time');
      const wsGuias = XLSX.utils.json_to_sheet(hojaGuias);
      wsGuias['!cols'] = [
        { wch: 19 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 14 },
        { wch: 15 }, { wch: 12 }, { wch: 8 }, { wch: 16 }, { wch: 16 }, { wch: 20 },
        { wch: 20 }, { wch: 18 }, { wch: 26 }, { wch: 10 }, { wch: 12 },
        { wch: 8 }, { wch: 9 }, { wch: 12 }, { wch: 14 }, { wch: 20 },
        { wch: 40 }, { wch: 18 },
      ];
      XLSX.utils.book_append_sheet(wb, wsGuias, 'Guías');
      XLSX.writeFile(wb, `on_time_${clienteId}${diaZoom ? `_${diaZoom}` : ''}_${format(new Date(), 'yyyy-MM-dd')}.xlsx`);
    } catch (err) {
      setErrorGuias(err instanceof Error ? err.message : 'Error al exportar el On Time');
    } finally {
      setExportandoOT(false);
    }
  };

  // Etiquetas de valor VERTICALES adaptativas: sobre un pico suben desde justo
  // encima del punto; en valle/ladera bajan desde justo debajo — nunca tapan el
  // punto ni cruzan la línea. Halo blanco (CSS) para leerse sobre el área.
  const renderEtiquetaCajas = (props: any) => {
    const { x, y, value, index } = props;
    const valor = Number(value);
    if (!valor || valor <= 0) return null;
    const prev = index > 0 ? (dataCajas[index - 1]?.cajas ?? null) : null;
    const next = index < dataCajas.length - 1 ? (dataCajas[index + 1]?.cajas ?? null) : null;
    const esPico = (prev === null || valor >= prev) && (next === null || valor >= next);
    const cx = Number(x) + 4; // la baseline queda en cx; los glifos se centran sobre el punto
    const cy = Number(y);
    const OFFSET = 8;
    return esPico ? (
      <text x={cx} y={cy - OFFSET} transform={`rotate(-90 ${cx} ${cy - OFFSET})`} textAnchor="start" className="DC-etiquetaCajas">
        {formatearEnteroCorto(valor)}
      </text>
    ) : (
      <text x={cx} y={cy + OFFSET} transform={`rotate(-90 ${cx} ${cy + OFFSET})`} textAnchor="end" className="DC-etiquetaCajas">
        {formatearEnteroCorto(valor)}
      </text>
    );
  };

  const formatoEje = (val: string) => {
    try {
      if (vistaCajas === 'diaria') return format(parseISO(val), 'd MMM', { locale: es });
      return format(parseISO(val + '-01'), 'MMM yy', { locale: es });
    } catch { return val; }
  };

  // Banda inferior del eje diario (mes + año) dibujada como celdas con bordes,
  // estilo tabla dinámica de Excel: cada mes encierra a sus días y el año
  // agrupa a sus meses. Recharts inyecta a Customized el `offset` (espacio
  // reservado alrededor del plot) y el `xAxisMap` (escalas). El borde inferior
  // del plot está en svgHeight - offset.bottom; de ahí hacia abajo: fila de
  // días (XAxis) y las bandas de mes/año de este componente.
  const renderBandaMeses = (props: any) => {
    if (!ejeDiario) return null;
    const escala = props?.xAxisMap?.[0]?.scale;
    const offset = props?.offset;
    if (!escala || !offset) return null;
    const x = (ts: number) => escala(ts);
    const ALTO_MES = 20;
    const ALTO_ANIO = 18;
    // Fin del eje de días (svgHeight - margen inferior) → ahí arrancan las bandas.
    const yTop = props.height - (props.margin?.bottom ?? 0);
    const BORDE = '#94a3b8';
    const TEXTO_MES = '#334155';
    const TEXTO_ANIO = '#64748b';
    const FONDO = '#f1f5f9';
    return (
      <g className="DC-bandaMeses">
        {/* Banda de meses: una celda por mes */}
        {ejeDiario.celdasMes.map((c, i) => {
          // La celda cubre hasta la mitad del hueco que la separa del siguiente
          // mes (o hasta su último día si es la última): encierra a SUS días.
          const esUltima = i === ejeDiario.celdasMes.length - 1;
          const x0 = x(c.inicio);
          const x1 = esUltima ? x(c.fin) : (x(c.fin) + x(ejeDiario.celdasMes[i + 1].inicio)) / 2;
          return (
            <g key={c.clave}>
              <rect
                x={x0}
                y={yTop}
                width={Math.max(x1 - x0, 0)}
                height={ALTO_MES}
                fill={FONDO}
                stroke={BORDE}
                strokeWidth={1}
              />
              <text
                x={(x0 + x1) / 2}
                y={yTop + ALTO_MES / 2}
                dominantBaseline="central"
                textAnchor="middle"
                fontSize={11}
                fontWeight={600}
                fill={TEXTO_MES}
              >
                {c.nombre}
              </text>
            </g>
          );
        })}
        {/* Banda de años: una celda por año, debajo de los meses */}
        {ejeDiario.celdasAnio.map(c => {
          const x0 = x(c.inicio);
          const x1 = x(c.fin);
          return (
            <g key={c.anio}>
              <rect
                x={x0}
                y={yTop + ALTO_MES + 1}
                width={Math.max(x1 - x0, 0)}
                height={ALTO_ANIO}
                fill="#ffffff"
                stroke={BORDE}
                strokeWidth={1}
              />
              <text
                x={(x0 + x1) / 2}
                y={yTop + ALTO_MES + 1 + ALTO_ANIO / 2}
                dominantBaseline="central"
                textAnchor="middle"
                fontSize={11}
                fill={TEXTO_ANIO}
              >
                {c.anio}
              </text>
            </g>
          );
        })}
      </g>
    );
  };

  // Tooltip: cajas + vehículos del período.
  const tooltipCajas = (props: any) => {
    if (!props.active || !props.payload || !props.payload.length) return null;
    const d = props.payload[0].payload as SerieCajas;
    const fechaTxt = vistaCajas === 'diaria'
      ? format(parseISO(d.periodo), "d 'de' MMMM yyyy", { locale: es })
      : format(parseISO(d.periodo + '-01'), 'MMMM yyyy', { locale: es });
    return (
      <div className="IG-tooltipSerie">
        <p className="IG-tooltipSerieFecha">{fechaTxt}</p>
        <p><span className="IG-tooltipEtapa" style={{ background: COLOR_CAJAS }} />Cajas: <b>{formatearEntero(d.cajas)}</b></p>
        <p className="IG-tooltipSerieSub">Vehículos: {formatearEntero(d.vehiculos)}</p>
      </div>
    );
  };

  // Tabla de detalle del drill-down / trazabilidad: una fila por vehículo con
  // su "+" que despliega los pedidos (destinatario, entrega, kg). Con
  // trazabilidad activa, el pedido Vulcano que hizo match queda resaltado.
  const TablaDetalleUso: React.FC<{ filas: FilaUso[] }> = ({ filas }) => (
    <div className="DC-guiaTablaWrapper">
      <table className="IG-tabla">
        <thead>
          <tr>
            <th title="Despliega los pedidos del vehículo: destinatario, entrega (guía) y kg de cada uno">▸</th>
            <th>Fecha</th>
            <th>Vehículo</th>
            <th title="Kg reales ÷ tope del tipo solicitado">% Uso</th>
            <th>Destino</th>
            <th>Veh Solicitado</th>
            <th>Kg Reales</th>
            <th title="Categoría que corresponde por los kg reales">Categoría (por kg)</th>
            <th title="Total Solicitado del vehículo (flete + desvío + puntos + cargue)">Costo Veh.</th>
            <th title="costo_teorico_vehiculo: tarifa teórica del destino según el tipo (flete base + puntos + cargue)">Costo Teór.</th>
            <th title="diferencia_flete = costo real − costo teórico: rojo sobrecosto, verde ahorro">Sobrecosto</th>
          </tr>
        </thead>
        <tbody>
          {filas.map(f => {
            const cv = String(f.consecutivo_vehiculo);
            const abierto = usoAbiertos.has(cv);
            return (
              <React.Fragment key={cv}>
                <tr className={abierto ? 'DC-usoFilaAbierta' : ''}>
                  <td>
                    <button
                      className={`DC-usoBtnExpandir ${abierto ? 'DC-usoBtnExpandirAbierto' : ''}`}
                      onClick={() => alternarUsoAbierto(cv)}
                      title={`${f.pedidos?.length || 0} pedido(s): destinatario, entrega y kg de cada uno`}
                      disabled={!f.pedidos?.length}
                    >
                      {abierto ? '−' : '+'}
                    </button>
                  </td>
                  <td>{formatearFecha(f.fecha)}</td>
                  <td className="DC-usoCeldaVeh">{f.consecutivo_vehiculo}</td>
                  <td className="DC-guiaCeldaNum">
                    {f.uso_pct == null ? '—' : (
                      <b style={{ color: colorUso(f.uso_pct) }}>{Math.round(f.uso_pct)}%</b>
                    )}
                  </td>
                  <td className="DC-guiaCeldaDest">{f.destino || '—'}</td>
                  <td>{f.tipo_solicitado}</td>
                  <td className="DC-guiaCeldaNum">{formatearEntero(f.kg_reales)}</td>
                  <td>{f.categoria_real}</td>
                  <td className="DC-guiaCeldaNum" title="Total Solicitado (flete + desvío + puntos + cargue)">
                    {f.costo_vehiculo ? formatearMoneda(f.costo_vehiculo) : '—'}
                  </td>
                  <td className="DC-guiaCeldaNum" title="Costo teórico del destino según el tipo">
                    {f.costo_teorico ? formatearMoneda(f.costo_teorico) : '—'}
                  </td>
                  <td className="DC-guiaCeldaNum" title={f.sobrecosto > 0 ? 'Sobrecosto: el real supera el teórico' : f.sobrecosto < 0 ? 'Ahorro: el real quedó por debajo del teórico' : 'Real = teórico'}>
                    <b style={{ color: f.sobrecosto > 0 ? '#DC2626' : f.sobrecosto < 0 ? '#16A34A' : undefined }}>
                      {f.sobrecosto ? formatearMoneda(f.sobrecosto) : '—'}
                    </b>
                  </td>
                </tr>
                {abierto && !!f.pedidos?.length && (
                  <tr className="DC-usoFilaDetalle">
                    <td colSpan={11}>
                      <table className="DC-usoSubTabla">
                        <thead>
                          <tr>
                            <th>Pedido</th>
                            <th title="Número de pedido Vulcano (numero_pedido)">Pedido Vulcano</th>
                            <th>Destinatario</th>
                            <th>Entrega (guía)</th>
                            <th>Kg</th>
                            <th>Cliente</th>
                            <th>Destino Real</th>
                          </tr>
                        </thead>
                        <tbody>
                          {f.pedidos.map((p, i) => {
                            const esHit = !!trazaUsoActiva
                              && !!p.pedido_vulcano
                              && p.pedido_vulcano.toUpperCase().includes(trazaUsoActiva.toUpperCase());
                            return (
                              <tr key={`${p.pedido}-${i}`} className={esHit ? 'DC-usoSubRowHit' : ''}>
                                <td>{p.pedido || '—'}</td>
                                <td className="DC-guiaCeldaNum">{p.pedido_vulcano || '—'}</td>
                                <td>{p.destinatario || '—'}</td>
                                <td className="DC-guiaCeldaNum">{p.entrega || '—'}</td>
                                <td className="DC-guiaCeldaNum">{formatearEntero(p.kilos)}</td>
                                <td>{p.cliente || '—'}</td>
                                <td>{p.destino_real || '—'}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const cerrarSesion = () => {
    document.cookie.split(';').forEach(cookie => {
      const cn = cookie.split('=')[0].trim();
      if (cn.includes('usuario') || cn.includes('cliente') || cn.includes('perfil') || cn.includes('regional'))
        document.cookie = `${cn}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
    });
    router.push('/LoginUsuario');
  };

  if (!cliente) {
    return (
      <div className="DC-container">
        <main className="DC-main">
          <div className="DC-vacio">
            <p>Cliente no encontrado: <strong>{clienteId}</strong></p>
            <button className="DC-botonVolver" onClick={() => router.push('/indicadores/clientes')}>← Volver al panel de clientes</button>
          </div>
        </main>
      </div>
    );
  }

  // (2026-10-30) Portal externo: título de la pestaña «TMS <cliente>».
  useEffect(() => {
    if (cliente) document.title = modoExterno ? `TMS ${cliente.nombre}` : cliente.nombre;
  }, [cliente, modoExterno]);

  return (
    // modoExterno (portal Mis Indicadores): tema CLARO (blancos y tonos
    // suaves con el verde de marca #98C74C) + ancho completo.
    <div className={modoExterno ? 'DC-container DC-portalClaro' : 'DC-container'}>
      {/* Header */}
      <header className="DC-header">
        <div className="DC-headerInner">
          <button className="DC-brand" onClick={() => router.push(rutaPanel)} title={modoExterno ? 'Mis indicadores' : 'Panel de clientes'}>
            <Image src={LOGO_INTEGRA} alt="Integra Logística" width={201} height={40} priority />
          </button>

          <div className="DC-logoCliente">
            <span className="DC-nombreCliente">{modoExterno ? `TMS ${cliente.nombre}` : cliente.nombre}</span>
          </div>

          <div className="DC-userZone" ref={menuRef}>
            <button className="DC-userBtn" onClick={() => setMenuAbierto(o => !o)}>
              {/* (2026-11-05) Portal externo: avatar circular verde con la
                  inicial (perfil ejecutivo del sistema de diseño Integra). */}
              {modoExterno ? (
                <span className="DC-avatarInicial" aria-hidden="true">
                  {(datosUsuario?.usuario || 'U').charAt(0)}
                </span>
              ) : (
                <FaUserCircle className="DC-userIcon" />
              )}
              <div className="DC-userInfo">
                <span className="DC-userName">{datosUsuario?.usuario || 'Usuario'}</span>
                <span className="DC-userPerfil">
                  {datosUsuario?.perfil}{datosUsuario?.regional ? ` · ${datosUsuario.regional}` : ''}
                </span>
              </div>
              <FaChevronDown className={`DC-chevron ${menuAbierto ? 'DC-chevronOpen' : ''}`} />
            </button>

            {menuAbierto && (
              <div className="DC-dropdown">
                {/* (2026-11-05) Cabecera del menú de usuario (portal externo):
                    nombre + rol, patrón del sistema de diseño Integra. */}
                {modoExterno && (
                  <div className="DC-dropCabecera">
                    <span className="DC-dropCabeceraNombre">{datosUsuario?.usuario || 'Usuario'}</span>
                    <span className="DC-dropCabeceraRol">{datosUsuario?.perfil || 'Colaborador'}</span>
                  </div>
                )}
                {/* (2026-11-05) El CLIENTE externo no ve «Mis indicadores»:
                    su portal ES esa ruta y aterriza directo al login (la
                    opción solo tiene sentido para ADMIN/VISUALIZADOR, que
                    llegan al portal desde el panel o el menú de indicadores). */}
                {(!modoExterno || (datosUsuario?.perfil || '').toUpperCase() !== 'CLIENTE') && (
                  <button className="DC-dropItem" onClick={() => { setMenuAbierto(false); router.push(rutaPanel); }}>
                    <FaChartBar /> {modoExterno ? 'Mis indicadores' : 'Panel de clientes'}
                  </button>
                )}
                {!modoExterno && (
                  <button className="DC-dropItem" onClick={() => { setMenuAbierto(false); router.push('/indicadores'); }}>
                    <FaChartBar /> Menú de indicadores
                  </button>
                )}
                {/* Divisor solo si hay algo arriba de «Cerrar sesión» */}
                {(!modoExterno || (datosUsuario?.perfil || '').toUpperCase() !== 'CLIENTE') && (
                  <div className="DC-dropDivider" />
                )}
                <button className="DC-dropItem DC-dropItemDanger" onClick={cerrarSesion}>
                  <FaSignOutAlt /> Cerrar sesión
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Filtros + chips de filtros activos + miga (rediseño 2026-12-18):
          - Escritorio: UNA fila compacta con etiquetas ARRIBA de cada
            selector, el segmento OT y Filtrar integrados.
          - Segunda fila: filtros activos como chips «Categoría: valor»
            (removibles UNO a UNO + «Limpiar filtros»); sin chips si todo
            está en «Todos».
          - Miga de período SOLO navegación (diferenciada de los chips).
          - `DC-actualizando`: barra fina verde mientras cargan los datos. */}
      <div className={`DC-filtrosSection ${cargandoGuias ? 'DC-actualizando' : ''}`}>
        <button
          className="DC-filtrosToggle"
          onClick={() => {
            setFiltrosAbiertos(a => !a);
            setDropdownAnioAbierto(false);
            setDropdownMesAbierto(false);
            setDropdownGrupoAbierto(false);
          }}
          aria-expanded={filtrosAbiertos}
          aria-controls="dc-filtros-panel"
        >
          <span>Filtros</span>
          {!filtrosAbiertos && <span className="DC-filtrosResumen">{resumenFiltros}</span>}
          <span className="DC-filtrosToggleFlecha" style={{ transform: filtrosAbiertos ? 'rotate(180deg)' : 'none' }}>▾</span>
        </button>
        <div id="dc-filtros-panel" className={`DC-filtrosPanel ${filtrosAbiertos ? '' : 'DC-filtrosOcultos'}`}>
          {/* Año */}
          <div className="DC-filtroGrupo DC-filtroAnio">
            <label>Año</label>
            <div className="DC-dropdownFiltro">
              <button className="DC-dropdownFiltroBtn" onClick={() => { setDropdownAnioAbierto(!dropdownAnioAbierto); setDropdownMesAbierto(false); setDropdownGrupoAbierto(false); setDestDropdownAbierto(false); setTipoServDropdownAbierto(false); }}>
                <span className="DC-dropdownFiltroTexto">
                  {aniosSeleccionados.length === 0
                    ? 'Todos'
                    : aniosSeleccionados.length === 1
                      ? String(aniosSeleccionados[0])
                      : `${aniosSeleccionados.length} años`}
                </span>
                <span className="DC-dropdownFiltroFlecha">▾</span>
              </button>
              {dropdownAnioAbierto && (
                <div className="DC-dropdownFiltroLista">
                  {aniosDisponibles.length === 0 ? (
                    <div className="DC-clienteOpcion">Cargando...</div>
                  ) : aniosDisponibles.map(a => (
                    <label key={a} className={`DC-dropdownFiltroItem ${aniosSeleccionados.includes(a) ? 'seleccionado' : ''}`}>
                      <input
                        type="checkbox"
                        checked={aniosSeleccionados.includes(a)}
                        onChange={() => {
                          setAniosSeleccionados(prev => prev.includes(a) ? prev.filter(x => x !== a) : [...prev, a].sort());
                        }}
                      />
                      {a}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Mes */}
          <div className="DC-filtroGrupo DC-filtroMes">
            <label>Mes</label>
            <div className="DC-dropdownFiltro">
              <button className="DC-dropdownFiltroBtn" onClick={() => { setDropdownMesAbierto(!dropdownMesAbierto); setDropdownAnioAbierto(false); setDropdownGrupoAbierto(false); setDestDropdownAbierto(false); setTipoServDropdownAbierto(false); }}>
                <span className="DC-dropdownFiltroTexto">
                  {mesesSeleccionados.length === 0
                    ? 'Todos'
                    : mesesSeleccionados.length === 1
                      ? MESES.find(m => m.valor === mesesSeleccionados[0])?.nombre
                      : `${mesesSeleccionados.length} meses`}
                </span>
                <span className="DC-dropdownFiltroFlecha">▾</span>
              </button>
              {dropdownMesAbierto && (
                <div className="DC-dropdownFiltroLista">
                  <label className={`DC-dropdownFiltroItem ${mesesSeleccionados.length === 0 ? 'seleccionado' : ''}`}>
                    <input type="checkbox" checked={mesesSeleccionados.length === 0} onChange={() => setMesesSeleccionados([])} />
                    Todos
                  </label>
                  {MESES.map(m => (
                    <label key={m.valor} className={`DC-dropdownFiltroItem ${mesesSeleccionados.includes(m.valor) ? 'seleccionado' : ''}`}>
                      <input
                        type="checkbox"
                        checked={mesesSeleccionados.includes(m.valor)}
                        onChange={() => {
                          setMesesSeleccionados(prev => prev.includes(m.valor) ? prev.filter(x => x !== m.valor) : [...prev, m.valor].sort((a, b) => a - b));
                        }}
                      />
                      {m.nombre}
                    </label>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Cliente (sub-grupo): SOLO para el informe de guías — filtra por el
              nombre con que el TMS registra cada parte del grupo (llega del
              backend en /guias). Oculto si el cliente no tiene sub-grupos. */}
          {gruposCliente.length > 1 && (
            <div className="DC-filtroGrupo DC-filtroCliente">
              <label title="Sub-grupo del cliente en el TMS (Fresenius Kabi / FK Servicio Técnico)">Cliente interno</label>
              <div className="DC-dropdownFiltro">
                <button className="DC-dropdownFiltroBtn" onClick={() => { setDropdownGrupoAbierto(!dropdownGrupoAbierto); setDropdownAnioAbierto(false); setDropdownMesAbierto(false); setDestDropdownAbierto(false); setTipoServDropdownAbierto(false); }}>
                  <span className="DC-dropdownFiltroTexto">{grupoSeleccionado ?? 'Todos'}</span>
                  <span className="DC-dropdownFiltroFlecha">▾</span>
                </button>
                {dropdownGrupoAbierto && (
                  <div className="DC-dropdownFiltroLista">
                    <label className={`DC-dropdownFiltroItem ${grupoSeleccionado === null ? 'seleccionado' : ''}`}>
                      <input type="radio" checked={grupoSeleccionado === null} onChange={() => setGrupoSeleccionado(null)} />
                      Todos
                    </label>
                    {gruposCliente.map(g => (
                      <label key={g} className={`DC-dropdownFiltroItem ${grupoSeleccionado === g ? 'seleccionado' : ''}`}>
                        <input type="radio" checked={grupoSeleccionado === g} onChange={() => setGrupoSeleccionado(g)} />
                        {g}
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* (2026-10-30) Cliente final = destinatario del TMS: autocomplete
              desde la 5ª letra + multi-selección; se aplica con Filtrar. */}
          <div className="DC-filtroGrupo DC-filtroDestFinal">
            <label title="Destinatario de la guía en el TMS">Cliente final</label>
            <div className="DC-dropdownFiltro">
              <button
                className="DC-dropdownFiltroBtn"
                onClick={() => {
                  setDestDropdownAbierto(o => !o);
                  setDropdownAnioAbierto(false);
                  setDropdownMesAbierto(false);
                  setDropdownGrupoAbierto(false);
                  setTipoServDropdownAbierto(false);
                }}
              >
                <span className="DC-dropdownFiltroTexto">
                  {destSel.length === 0
                    ? 'Todos'
                    : destSel.length === 1
                      ? (destSel[0].length > 18 ? `${destSel[0].slice(0, 17)}…` : destSel[0])
                      : `${destSel.length} seleccionados`}
                </span>
                <span className="DC-dropdownFiltroFlecha">▾</span>
              </button>
              {destDropdownAbierto && (
                <div className="DC-dropdownFiltroLista DC-destLista">
                  <InputDestinatario onEstable={setBusquedaDest} />
                  {cargandoDest && <div className="DC-destEstado">Buscando…</div>}
                  {busquedaDest.trim().length < 5 && !cargandoDest && (
                    <div className="DC-destEstado">Escribe al menos 5 letras para ver los destinatarios</div>
                  )}
                  {opcionesDest.map(op => (
                    <label key={op} className={`DC-dropdownFiltroItem ${destSel.includes(op) ? 'seleccionado' : ''}`}>
                      <input
                        type="checkbox"
                        checked={destSel.includes(op)}
                        onChange={() => {
                          setDestSel(prev => prev.includes(op) ? prev.filter(x => x !== op) : [...prev, op]);
                        }}
                      />
                      {op}
                    </label>
                  ))}
                  {busquedaDest.trim().length >= 5 && !cargandoDest && opcionesDest.length === 0 && (
                    <div className="DC-clienteOpcion">Sin resultados para «{busquedaDest.trim()}»</div>
                  )}
                  {destSel.length > 0 && (
                    <button type="button" className="DC-destLimpiar" onClick={() => setDestSel([])}>
                      ✕ Limpiar selección ({destSel.length})
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* (2026-11-03) Tipo servicio (fórmula BB del Excel OT): 5 opciones
              fijas, multi-selección; se aplica con Filtrar. */}
          <div className="DC-filtroGrupo DC-filtroTipoServ">
            <label title="Tipo de servicio derivado de la guía y el cliente (fórmula del Excel OT)">Servicio</label>
            <div className="DC-dropdownFiltro">
              <button
                className="DC-dropdownFiltroBtn"
                onClick={() => {
                  setTipoServDropdownAbierto(o => !o);
                  setDropdownAnioAbierto(false);
                  setDropdownMesAbierto(false);
                  setDropdownGrupoAbierto(false);
                  setDestDropdownAbierto(false);
                }}
              >
                <span className="DC-dropdownFiltroTexto">
                  {tipoServSel.length === 0
                    ? 'Todos'
                    : tipoServSel.length === 1
                      ? (tipoServSel[0].length > 16 ? `${tipoServSel[0].slice(0, 15)}…` : tipoServSel[0])
                      : `${tipoServSel.length} seleccionados`}
                </span>
                <span className="DC-dropdownFiltroFlecha">▾</span>
              </button>
              {tipoServDropdownAbierto && (
                <div className="DC-dropdownFiltroLista">
                  {TIPOS_SERVICIO.map(t => (
                    <label key={t} className={`DC-dropdownFiltroItem ${tipoServSel.includes(t) ? 'seleccionado' : ''}`}>
                      <input
                        type="checkbox"
                        checked={tipoServSel.includes(t)}
                        onChange={() => {
                          setTipoServSel(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t]);
                        }}
                      />
                      {t}
                    </label>
                  ))}
                  {tipoServSel.length > 0 && (
                    <button type="button" className="DC-destLimpiar" onClick={() => setTipoServSel([])}>
                      ✕ Limpiar selección ({tipoServSel.length})
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* (2026-12-18) Modo global del OT: AJUSTADO (oficial, de primeras)
              ⇄ ÁCIDO (como se calculaba antes del ajuste de la cita de
              entrega, juzgado contra la promesa de tarifa). Aplica AL INSTANTE
              (sin «Filtrar»: las series ya vienen del backend) y afecta TODO
              el dashboard: OT por período, On Time vs meta, tacómetro,
              ciudad/destinatario y el modal de destinatario. */}
          {serieOTAcidaActiva && (
            <div className="DC-filtroGrupo DC-filtroOTModo">
              <label title="Cómo se calcula el On Time que ves en todo el dashboard">OT</label>
              <div className="DC-segmentoOT" role="group" aria-label="Modo del On Time">
                <button
                  type="button"
                  className={`DC-segmentoOTBtn ${!otAcido ? 'DC-segmentoOTBtnActivo' : ''}`}
                  onClick={() => setOtAcido(false)}
                  title="Cálculo oficial: la cita de entrega manda, medida POR DÍA (la franja es informativa)"
                >Ajustado</button>
                <button
                  type="button"
                  className={`DC-segmentoOTBtn ${otAcido ? 'DC-segmentoOTBtnActivo' : ''}`}
                  onClick={() => setOtAcido(true)}
                  title="Medición estricta: juzgada contra la promesa de tarifa y con la franja de la cita al detalle (fuera de franja = «No cumplieron cita»)"
                >Ácido</button>
              </div>
            </div>
          )}

          <div className="DC-filtroAccion">
            <label aria-hidden="true">&nbsp;</label>
            <button
              className="DC-botonActualizar"
              disabled={cargandoGuias}
              onClick={() => { aplicarFiltros(); setDropdownAnioAbierto(false); setDropdownMesAbierto(false); setDropdownGrupoAbierto(false); setDestDropdownAbierto(false); setTipoServDropdownAbierto(false); }}
            >
              {cargandoGuias ? 'Actualizando…' : 'Filtrar'}
            </button>
          </div>
        </div>

        {/* (2026-12-18) Filtros ACTIVOS como chips: una fila compacta con
            «Categoría: valor», removibles UNO A UNO (sin tocar los demás) +
            «Limpiar filtros» discreto. Los campos en «Todos» NO aparecen.
            La miga de abajo queda solo como NAVEGACIÓN (diferenciada). */}
        {(filtrosAplicados.anios.length > 0 || filtrosAplicados.meses.length > 0 || diaOT
          || grupoAplicado || trazaActiva || destAplicado.length > 0 || tipoServAplicado.length > 0
          || segSelOT.size > 0) && (
          <div className="DC-filtrosChips">
            {filtrosAplicados.anios.map(a => (
              <button key={`fa-${a}`} type="button" className="DC-chipFiltro" onClick={() => quitarAnioMiga(a)} title={`Quitar el filtro Año: ${a}`}>
                <span className="DC-chipFiltroCat">Año</span> {a} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            ))}
            {filtrosAplicados.meses.map(m => (
              <button key={`fm-${m}`} type="button" className="DC-chipFiltro" onClick={() => quitarMesMiga(m)} title={`Quitar el filtro Mes: ${MESES.find(x => x.valor === m)?.nombre ?? ''}`}>
                <span className="DC-chipFiltroCat">Mes</span> {MESES.find(x => x.valor === m)?.nombre ?? m} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            ))}
            {diaOT && (
              <button type="button" className="DC-chipFiltro" onClick={quitarDiaMiga} title="Salir del zoom de día (vuelve a la vista diaria del período)">
                <span className="DC-chipFiltroCat">Día{diaCampoOT === 'promesa' ? ' (promesa)' : ''}</span> {format(parseISO(diaOT), "d 'de' MMMM", { locale: es })} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            )}
            {grupoAplicado && (
              <button type="button" className="DC-chipFiltro" onClick={quitarGrupoMiga} title="Quitar el filtro de cliente interno">
                <span className="DC-chipFiltroCat">Cliente interno</span> {grupoAplicado} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            )}
            {destAplicado.map(v => (
              <button key={`fd-${v}`} type="button" className="DC-chipFiltro" onClick={() => quitarDestValor(v)} title={`Quitar el destinatario ${v}`}>
                <span className="DC-chipFiltroCat">Cliente final</span> {v.length > 26 ? `${v.slice(0, 25)}…` : v} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            ))}
            {tipoServAplicado.map(v => (
              <button key={`ft-${v}`} type="button" className="DC-chipFiltro" onClick={() => quitarTipoServValor(v)} title={`Quitar el tipo de servicio ${v}`}>
                <span className="DC-chipFiltroCat">Servicio</span> {v} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            ))}
            {/* (2026-12-18) Filtro de ESTADOS de la leyenda del OT: también es
                un filtro activo — un chip por estado seleccionado (removible
                UNO a UNO; aplica a ambos gráficos OT, ciudad/destinatario y
                el modal de destinatario). */}
            {[...segSelOT].map(clave => {
              const seg = segmentosOTVista.find(s => s.clave === clave);
              if (!seg) return null;
              return (
                <button key={`fe-${clave}`} type="button" className="DC-chipFiltro" onClick={() => alternarSegmentoOT(clave)} title={`Quitar el estado ${seg.etiqueta} del filtro de estados`}>
                  <span className="DC-chipFiltroCat">Estado</span> {seg.etiqueta} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
                </button>
              );
            })}
            {trazaActiva && (
              <button type="button" className="DC-chipFiltro" onClick={limpiarTraza} title="Quitar la búsqueda de trazabilidad">
                <span className="DC-chipFiltroCat">Búsqueda</span> {trazaActiva} <span className="DC-chipFiltroX" aria-hidden="true">✕</span>
              </button>
            )}
            <button type="button" className="DC-limpiarFiltros" onClick={limpiarFiltros} title="Volver a los filtros con que carga la página (año actual, sin mes, servicio CARGA en el portal)">
              Limpiar filtros
            </button>
          </div>
        )}

        {/* Breadcrumb de período — SIEMPRE visible (ubicación actual clara):
            raíz «Histórico» › años › meses › día en zoom. Los niveles
            anteriores son clicables (volver); el último va resaltado y sin
            acción. Los filtros NO-período (cliente, trazabilidad) van después
            del divisor como chips removibles. */}
        <nav className="DC-breadcrumb" aria-label="Período activo">
          <ol className="DC-bcRuta">
            {(filtrosAplicados.anios.length > 0 || filtrosAplicados.meses.length > 0 || (diaOT && bucketDiaOT)) ? (
              <li>
                <button type="button" className="DC-bcLink" onClick={irAHistorico} title="Volver a todo el histórico">
                  Histórico
                </button>
                <span className="DC-bcSep" aria-hidden="true">›</span>
              </li>
            ) : (
              <li><span className="DC-bcActual" aria-current="page">Todo el histórico</span></li>
            )}
            {filtrosAplicados.anios.length > 0 && (
              <li>
                {(filtrosAplicados.meses.length > 0 || (diaOT && bucketDiaOT)) ? (
                  <>
                    <button type="button" className="DC-bcLink" onClick={irAlAnio} title="Volver a todos los meses de este año">
                      {lblAnios}
                    </button>
                    <span className="DC-bcSep" aria-hidden="true">›</span>
                  </>
                ) : (
                  <span className="DC-bcActual" aria-current="page">{lblAnios}</span>
                )}
              </li>
            )}
            {filtrosAplicados.meses.length > 0 && (
              <li>
                {diaOT && bucketDiaOT ? (
                  <>
                    <button type="button" className="DC-bcLink" onClick={irAlMes} title="Volver a la vista diaria del mes">
                      {lblMeses}
                    </button>
                    <span className="DC-bcSep" aria-hidden="true">›</span>
                  </>
                ) : (
                  <span className="DC-bcActual" aria-current="page">{lblMeses}</span>
                )}
              </li>
            )}
            {diaOT && bucketDiaOT && (
              <li>
                <span className="DC-bcActual" aria-current="page">
                  {format(parseISO(diaOT), "d 'de' MMMM", { locale: es })}
                </span>
              </li>
            )}
          </ol>
          {/* (2026-12-18) La miga quedó SOLO navegación (ruta de período, sin
              chips): los filtros activos removibles viven en la fila de chips
              DC-filtrosChips — visual y funcionalmente diferenciados. */}
        </nav>
      </div>

      {/* Contenido */}
      <main className="DC-main">
        {!modoExterno && cargando ? (
          <>
            <SkeletonGrafico />
            <SkeletonGrafico bajo />
          </>
        ) : !modoExterno && error ? (
          <div className="DC-error">
            <p>{error}</p>
            <button className="DC-reintentar" onClick={obtenerDatos}>Reintentar</button>
          </div>
        ) : (
          <>
            {/* (2026-10-31) Pestañas del portal: «Gerenciales» (gráficos),
                «Operación» (cards de atención) y «Trazabilidad» (consulta de
                guía en Siscore). */}
            {modoExterno && (
              <div className="DC-pestanas" role="tablist" aria-label="Secciones del portal">
                <button
                  type="button"
                  role="tab"
                  aria-selected={pestanaPortal === 'gerenciales'}
                  className={`DC-pestanaBtn ${pestanaPortal === 'gerenciales' ? 'DC-pestanaBtnActiva' : ''}`}
                  onClick={() => cambiarPestana('gerenciales')}
                >
                  📊 Gerenciales
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pestanaPortal === 'trazabilidad'}
                  className={`DC-pestanaBtn ${pestanaPortal === 'trazabilidad' ? 'DC-pestanaBtnActiva' : ''}`}
                  onClick={() => cambiarPestana('trazabilidad')}
                >
                  {/* (2026-12-18) Renombrada a pedido del área — el slug de la
                      URL/telemetría sigue siendo 'trazabilidad' (nada rompe). */}
                  🧭 Consulta tu guía
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={pestanaPortal === 'operacion'}
                  className={`DC-pestanaBtn ${pestanaPortal === 'operacion' ? 'DC-pestanaBtnActiva' : ''}`}
                  onClick={() => cambiarPestana('operacion')}
                >
                  🚛 Operación
                </button>
              </div>
            )}

            {/* (2026-10-31) Vista OPERACIÓN: cards de atención del período
                filtrado (mismos datos del fetch de /guias). (2026-11-10,
                tarde) + cards CLICABLES de guías en curso / No aplica: el
                contador sale del resumen de /guias (gratis) y el clic abre SU
                tabla bajo demanda (carga perezosa — /pendientes NO se
                consulta con la carga de la página). */}
            {modoExterno && pestanaPortal === 'operacion' && (() => {
              return (
                /* (2026-12-21) DOS grupos de cards: las informativas (sin
                   clic, filo neutro) y las de SEGUIMIENTO (clicables, filo
                   verde + flecha) — cada grupo con SU fila y caption. */
                <div className="DC-opGrupos">
                <section className="DC-opGrupo">
                  <p className="DC-opGrupoTitulo">Actividad del período</p>
                  <div className="DC-opStats">
                  {([
                    { icono: '📦', etiqueta: 'Pedidos entregados', valor: resumenGuias?.entregadas },
                    { icono: '👥', etiqueta: 'Destinatarios atendidos', valor: resumenGuias?.destinatarios_atendidos },
                    { icono: '📍', etiqueta: 'Ciudades atendidas', valor: resumenGuias?.ciudades_atendidas },
                  ] as const).map(c => (
                    <div key={c.etiqueta} className="DC-opStat DC-opStatInfo">
                      <span className="DC-opStatIcono" aria-hidden="true">{c.icono}</span>
                      <span className={`DC-opStatValor ${cargandoGuias ? 'DC-opStatShimmer' : ''}`}>
                        {cargandoGuias ? '' : formatearEntero(c.valor ?? 0)}
                      </span>
                      <span className="DC-opStatLabel">{c.etiqueta}</span>
                    </div>
                  ))}
                  </div>
                </section>
                <section className="DC-opGrupo">
                  <p className="DC-opGrupoTitulo">
                    Seguimiento <span className="DC-opGrupoNota">clic en una card para ver su detalle</span>
                  </p>
                  <div className="DC-opStats">
                  {/* (2026-12-18) La card «No aplica» se QUITÓ a pedido del
                      área; entra «Devoluciones totales» (contador gratis del
                      resumen ot_devolucion_total). */}
                  {([
                    { seccion: 'vencidas', icono: '🔴', etiqueta: 'Pendientes vencidas', valor: resumenGuias?.ot_pendientes_vencidas },
                    { seccion: 'pendientes', icono: '🕒', etiqueta: 'Pendientes en curso', valor: resumenGuias?.ot_pendientes },
                    { seccion: 'devoluciones', icono: '↩', etiqueta: 'Devoluciones totales', valor: resumenGuias?.ot_devolucion_total },
                  ] as const).map(c => (
                    <button
                      key={c.seccion}
                      type="button"
                      className={`DC-opStat DC-opStatBtn ${tablaPendAbierta === c.seccion ? 'DC-opStatBtnActiva' : ''}`}
                      onClick={() => alternarTablaPend(c.seccion)}
                      aria-expanded={tablaPendAbierta === c.seccion}
                      title={tablaPendAbierta === c.seccion ? 'Cerrar la tabla' : 'Ver el detalle en tabla (con export a Excel)'}
                    >
                      <span className="DC-opStatIcono" aria-hidden="true">{c.icono}</span>
                      <span className={`DC-opStatValor ${cargandoGuias ? 'DC-opStatShimmer' : ''}`}>
                        {cargandoGuias ? '' : formatearEntero(c.valor ?? 0)}
                      </span>
                      <span className="DC-opStatLabel">
                        {c.etiqueta} <span className="DC-opStatAccion" aria-hidden="true">{tablaPendAbierta === c.seccion ? '▲' : '▾'}</span>
                      </span>
                    </button>
                  ))}
                  {/* (2026-12-21) Card «Cumplimiento de citas»: % CON FRANJA de
                      las entregadas con cita del filtro. Solo se renderiza si
                      el backend envía el contador (degradación: backend
                      primero). El veredicto de la tabla lo calcula el backend. */}
                  {resumenGuias && resumenGuias.citas_total != null && (
                    <button
                      type="button"
                      className={`DC-opStat DC-opStatBtn ${tablaPendAbierta === 'citas' ? 'DC-opStatBtnActiva' : ''}`}
                      onClick={() => alternarTablaPend('citas')}
                      aria-expanded={tablaPendAbierta === 'citas'}
                      title={`${tablaPendAbierta === 'citas' ? 'Cerrar la tabla' : 'Ver el detalle en tabla (con export a Excel)'} — % de guías entregadas con cita que cumplieron el día de la cita Y su franja horaria`}
                    >
                      <span className="DC-opStatIcono" aria-hidden="true">📅</span>
                      <span
                        className={`DC-opStatValor ${cargandoGuias ? 'DC-opStatShimmer' : ''}`}
                        style={cargandoGuias || resumenGuias.citas_pct == null ? undefined : { color: colorOTTexto(resumenGuias.citas_pct) }}
                      >
                        {cargandoGuias ? '' : pctCampoTxt(resumenGuias.citas_pct ?? null)}
                      </span>
                      <span className="DC-opStatSub">
                        {resumenGuias.citas_cumplen ?? 0} de {resumenGuias.citas_total} guías
                        {(resumenGuias.citas_amparadas || 0) > 0 ? ` · ${resumenGuias.citas_amparadas} con novedad` : ''}
                      </span>
                      <span className="DC-opStatLabel">
                        Cumplimiento de citas <span className="DC-opStatAccion" aria-hidden="true">{tablaPendAbierta === 'citas' ? '▲' : '▾'}</span>
                      </span>
                    </button>
                  )}
                  </div>
                </section>
                </div>
              );
            })()}

            {/* (2026-11-10, tarde) Tabla de la card ABIERTA (una a la vez):
                /pendientes se consulta SOLO al abrir la card y al cambiar los
                filtros con la tabla abierta (carga perezosa). Encabezados
                ORDENABLES (asc → desc → orden de origen), buscador, guía
                clicable a la Trazabilidad y EXPORT EXCEL de la sección (respeta
                los filtros del dashboard; el buscador es solo ayuda visual). */}
            {modoExterno && pestanaPortal === 'operacion' && tablaPendAbierta && (() => {
              const seccion = tablaPendAbierta;
              const esVencidas = seccion === 'vencidas';
              const esCitas = seccion === 'citas';
              const filas = pendientesOp?.[seccion] ?? [];
              const columnas = esCitas ? COLUMNAS_CITAS : COLUMNAS_PEND(seccion);
              const q = filtroPend[seccion].trim().toLowerCase();
              const ord = ordenPend[seccion];
              const filtradas = q
                ? filas.filter(p =>
                    [p.guia, p.destinatario, p.ciudad_destino]
                      .some(v => (v || '').toString().toLowerCase().includes(q)))
                : filas;
              const visibles = ord
                ? [...filtradas].sort((a, b) => {
                    const va = valorOrdenPend(a, ord.campo);
                    const vb = valorOrdenPend(b, ord.campo);
                    const cmp = typeof va === 'number' && typeof vb === 'number'
                      ? va - vb
                      : String(va).localeCompare(String(vb), 'es');
                    return ord.asc ? cmp : -cmp;
                  })
                : filtradas;
              /* (2026-12-21) Paginación client-side del modal: render de a
                 POR_PAGINA_PEND filas. La página se acota al total vigente
                 (el buscador puede encogerlo). */
              const totalPaginas = Math.max(1, Math.ceil(visibles.length / POR_PAGINA_PEND));
              const pagina = Math.min(Math.max(1, paginaPend[seccion]), totalPaginas);
              const inicio = (pagina - 1) * POR_PAGINA_PEND;
              const filasPagina = visibles.slice(inicio, inicio + POR_PAGINA_PEND);
              // Ventana de páginas numeradas alrededor de la actual (con …).
              const paginasBoton: (number | '…')[] = [];
              for (let i = 1; i <= totalPaginas; i++) {
                if (i === 1 || i === totalPaginas || Math.abs(i - pagina) <= 1) {
                  paginasBoton.push(i);
                } else if (paginasBoton[paginasBoton.length - 1] !== '…') {
                  paginasBoton.push('…');
                }
              }
              const titulos: Record<SeccionPend, string> = {
                vencidas: '🔴 Pendientes vencidas',
                pendientes: '🕒 Pendientes en curso',
                no_aplica: '⚪ No aplica',
                devoluciones: '↩ Devoluciones totales',
                citas: '📅 Cumplimiento de citas',
              };
              const subs: Record<SeccionPend, string> = {
                vencidas: 'En curso que ya pasaron su cita o fecha promesa sin entrega — de la más atrasada a la menos',
                pendientes: 'En curso aún dentro de su cita o fecha promesa — la que vence primero arriba',
                no_aplica: 'Sin cita ni fecha promesa evaluable — fuera del % OT — la más reciente primero',
                devoluciones: 'La carga volvió completa al remitente (novedad DEVOLUCIÓN TOTAL) — cuentan como cumplidas en el % OT; la más reciente primero',
                citas: 'Guías entregadas con cita del período — cumplió quien entregó a más tardar el día de la cita Y dentro de su franja (entregar antes de la cita también cumple; sin franja u hora de llegada se juzga solo por día)',
              };
              const vacios: Record<SeccionPend, string> = {
                vencidas: 'No hay guías pendientes vencidas',
                pendientes: 'No hay guías en curso pendientes',
                no_aplica: 'No hay guías sin promesa evaluable',
                devoluciones: 'No hay devoluciones totales en el período',
                citas: 'No hay guías entregadas con cita en el período',
              };
              return (
                /* (2026-12-21) El detalle vive en un MODAL a pantalla completa:
                   cierre con ✕, clic en el fondo o Escape; misma animación de
                   entrada que los demás modales (DC-modalEntra). */
                <div className="DC-modalFondo DC-modalPendFondo" onClick={() => setTablaPendAbierta(null)}>
                  <div
                    className="DC-modalCard DC-modalPendCard"
                    onClick={e => e.stopPropagation()}
                    role="dialog"
                    aria-modal="true"
                    aria-label={titulos[seccion]}
                  >
                  <div className="IG-graficoHeader">
                    <div className="IG-graficoTituloWrap">
                      <h2 className="IG-graficoTitulo">
                        {titulos[seccion]}
                        <span className="DC-detalleDiaN">
                          {cargandoPendientes
                            ? '…'
                            : `${formatearEntero(visibles.length)}${visibles.length !== filas.length ? ` de ${formatearEntero(filas.length)}` : ''} guías`}
                        </span>
                      </h2>
                      <p className="IG-graficoSub">{subs[seccion]}</p>
                    </div>
                    <div className="DC-detalleDiaAcciones">
                      <button
                        className="DC-botonExcelOT"
                        onClick={() => exportarPendientesExcel(seccion)}
                        disabled={!filas.length}
                        title="Descargar TODAS las guías de esta sección en Excel (respeta los filtros del dashboard)"
                      >
                        <span className="DC-iconoExcel" aria-hidden="true">X</span> Excel
                      </button>
                      <button className="DC-detalleDiaCerrar" onClick={() => setTablaPendAbierta(null)} title="Cerrar (Escape)">
                        ✕
                      </button>
                    </div>
                  </div>
                  {!cargandoPendientes && !errorPendientes && filas.length > 0 && (
                    /* Buscador de la tabla (guía / destinatario / ciudad). */
                    <div className="DC-pendToolbar">
                      <div className="DC-pendBuscar">
                        <span aria-hidden="true">🔎</span>
                        <input
                          type="text"
                          placeholder="Buscar guía, destinatario o ciudad…"
                          value={filtroPend[seccion]}
                          onChange={e => {
                            const v = e.target.value;
                            setFiltroPend(prev => ({ ...prev, [seccion]: v }));
                            setPaginaPend(prev => ({ ...prev, [seccion]: 1 }));
                          }}
                        />
                        {filtroPend[seccion] && (
                          <button
                            type="button"
                            className="DC-pendBuscarLimpiar"
                            onClick={() => {
                              setFiltroPend(prev => ({ ...prev, [seccion]: '' }));
                              setPaginaPend(prev => ({ ...prev, [seccion]: 1 }));
                            }}
                            title="Limpiar la búsqueda"
                          >✕</button>
                        )}
                      </div>
                    </div>
                  )}
                  {cargandoPendientes ? (
                    <CamionCargando texto="Cargando guías…" alto={120} />
                  ) : errorPendientes ? (
                    <p className="DC-opError">❗ {errorPendientes} <button type="button" className="DC-reintentar" onClick={obtenerPendientes}>Reintentar</button></p>
                  ) : filas.length === 0 ? (
                    <div className="IG-sinDatos"><p>{vacios[seccion]}</p></div>
                  ) : visibles.length === 0 ? (
                    <div className="IG-sinDatos"><p>Sin resultados para «{filtroPend[seccion].trim()}»</p></div>
                  ) : (
                    <>
                    <div className="DC-detalleDiaTabla DC-pendTabla DC-pendTablaModal">
                      <table className="IG-tabla">
                        <thead>
                          <tr>
                            {columnas.map(c => {
                              const activo = ord?.campo === c.clave;
                              return (
                                <th key={c.clave} title={c.title} aria-sort={activo ? (ord!.asc ? 'ascending' : 'descending') : 'none'}>
                                  <button
                                    type="button"
                                    className={`DC-pendOrd ${activo ? 'DC-pendOrdActivo' : ''}`}
                                    onClick={() => {
                                      alternarOrdenPend(seccion, c.clave);
                                      setPaginaPend(prev => ({ ...prev, [seccion]: 1 }));
                                    }}
                                    title={`Ordenar por ${c.etiqueta}${activo ? (ord!.asc ? ' (ascendente)' : ' (descendente)') : ''}`}
                                  >
                                    {c.etiqueta}
                                    <span className="DC-pendOrdFlecha" aria-hidden="true">
                                      {activo ? (ord!.asc ? '▲' : '▼') : '⇅'}
                                    </span>
                                  </button>
                                </th>
                              );
                            })}
                          </tr>
                        </thead>
                        <tbody>
                          {filasPagina.map(p => (
                            <tr key={p.guia}>
                              <td className="DC-guiaCeldaNum">{celdaGuiaTraza(p.guia)}</td>
                              <td className="DC-guiaCeldaDest">{p.destinatario ?? '—'}</td>
                              <td className="DC-guiaCeldaDest">{p.ciudad_destino || '—'}</td>
                              <td>{p.fecha_emision ? formatearFecha(p.fecha_emision).replaceAll('-', '/') : '—'}</td>
                              <td>{celdaLimite(p)}</td>
                              {esCitas ? (
                                /* (2026-12-21) Sección «citas»: la entrega con
                                   su franja, hora de llegada y VEREDICTO. */
                                <>
                                  <td>{p.fecha_entrega ? formatearFecha(p.fecha_entrega).replaceAll('-', '/') : '—'}</td>
                                  <td className="DC-guiaCeldaNum">{p.dias_vs_cita == null ? '—' : p.dias_vs_cita}</td>
                                  <td className="DC-guiaCeldaNum">{p.franja_cita || '—'}</td>
                                  <td className="DC-guiaCeldaNum">{p.hora_llegada || '—'}</td>
                                  <td>{celdaVeredictoCita(p)}</td>
                                </>
                              ) : (
                                seccion !== 'no_aplica' && <td>{celdaDiasLimite(p, esVencidas)}</td>
                              )}
                              <td>
                                {p.estado
                                  ? <span className={`DC-guiaChip ${claseChipEstado(p.estado)}`}>{p.estado}</span>
                                  : <span title={`Estado original del TMS: ${p.estado_crudo || '(vacío)'}`}>—</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {/* (2026-12-21) Paginación del modal: ‹ páginas › +
                        «Mostrando X–Y de Z» (client-side). */}
                    <div className="DC-pendPag">
                      <span className="DC-pendPagInfo">
                        Mostrando {formatearEntero(inicio + 1)}–{formatearEntero(Math.min(inicio + POR_PAGINA_PEND, visibles.length))} de {formatearEntero(visibles.length)}
                      </span>
                      <div className="DC-pendPagBotones">
                        <button
                          type="button"
                          className="DC-pendPagBtn"
                          disabled={pagina <= 1}
                          onClick={() => setPaginaPend(prev => ({ ...prev, [seccion]: pagina - 1 }))}
                          title="Página anterior"
                        >‹</button>
                        {paginasBoton.map((n, i) => n === '…' ? (
                          <span key={`sep${i}`} className="DC-pendPagSep">…</span>
                        ) : (
                          <button
                            key={n}
                            type="button"
                            className={`DC-pendPagBtn ${n === pagina ? 'DC-pendPagBtnAct' : ''}`}
                            onClick={() => setPaginaPend(prev => ({ ...prev, [seccion]: n }))}
                            aria-current={n === pagina ? 'page' : undefined}
                          >{n}</button>
                        ))}
                        <button
                          type="button"
                          className="DC-pendPagBtn"
                          disabled={pagina >= totalPaginas}
                          onClick={() => setPaginaPend(prev => ({ ...prev, [seccion]: pagina + 1 }))}
                          title="Página siguiente"
                        >›</button>
                      </div>
                    </div>
                  </>
                  )}
                  </div>
                </div>
              );
            })()}

            {/* (2026-10-30) Vista TRAZABILIDAD (nació como Operación): consulta
                de guía en Siscore por SOAP — mismo servicio del bot de
                WhatsApp. */}
            {modoExterno && pestanaPortal === 'trazabilidad' && (
              <div className="IG-graficoContainer DC-opCard">
                <div className="IG-graficoHeader">
                  <div className="IG-graficoTituloWrap">
                    <h2 className="IG-graficoTitulo">🔎 Consulta de guía</h2>
                  </div>
                </div>
                <p className="IG-graficoSub">Toda la información y el estado actual de tus guías</p>
                <div className="DC-opBusqueda">
                  <input
                    className="DC-opInput"
                    type="text"
                    inputMode="numeric"
                    placeholder="Número de guía (ej: 7220123268)"
                    value={inputGuiaOp}
                    onChange={e => setInputGuiaOp(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && consultarGuiaSiscore()}
                    disabled={consultandoGuiaOp}
                  />
                  <button type="button" className="DC-opBtn" onClick={() => consultarGuiaSiscore()} disabled={consultandoGuiaOp || !inputGuiaOp.trim()}>
                    {consultandoGuiaOp ? 'Consultando…' : 'Consultar'}
                  </button>
                </div>
                {/* (2026-11-10) Espera de la consulta: camión Lottie de marca
                    (ruedas + pista + rebote) en vez del texto plano. */}
                {consultandoGuiaOp && <CamionCargando texto="Buscando la guía…" alto={140} />}
                {errorGuiaOp && <p className="DC-opError">❗ {errorGuiaOp}</p>}
                {resultadoGuiaOp && !resultadoGuiaOp.exists && (
                  <div className="IG-sinDatos"><p>La guía <b>{resultadoGuiaOp.guia}</b> no fue encontrada. Verifica el número e intenta de nuevo</p></div>
                )}
                {resultadoGuiaOp?.exists && resultadoGuiaOp.data && (() => {
                  const d = resultadoGuiaOp.data;
                  const movimientos: { FecMov?: string; DetalleMov?: string; Tipo_Movimiento?: string }[] = d.Movimientos || [];
                  const campo = (titulo: string, valor: string | number | null | undefined) => (
                    <div className="DC-opCampo">
                      <span className="DC-opCampoTitulo">{titulo}</span>
                      <span className="DC-opCampoValor">{valor != null && String(valor).trim() !== '' ? String(valor) : '—'}</span>
                    </div>
                  );
                  const ciudad = d.CiuDes || resultadoGuiaOp.ciudad_destino_tms;
                  const esEntregada = String(d.Estado || '').toUpperCase().includes('ENTREGA');
                  // (2026-11-02) Entrega DIGITALIZADA → en vez del tracking
                  // genérico, link directo al soporte gráfico que publica
                  // Siscore: .../imagenes/<año>/<mes>/<día de EMISIÓN>/<guía>.png
                  const esDigitalizada = String(d.Estado || '').toUpperCase().includes('DIGITALIZADA');
                  const fechaEmisionGuia = String(resultadoGuiaOp.ot?.fecha_emision || d.FecEnv || '').slice(0, 10);
                  const urlEvidencia = esDigitalizada && /^\d{4}-\d{2}-\d{2}$/.test(fechaEmisionGuia)
                    ? `https://integra.appsiscore.com/app/xMr3hVYKKkVzL0gGjnCFySIRO6RLPLb1qUb1bwop94Zq8Of/xMr3hVYKKkVzL0gGjnCFySIRO6RLPLb1qUb1bwop94Zq8Of/imagenes/${fechaEmisionGuia.replaceAll('-', '/')}/${resultadoGuiaOp.guia}.png`
                    : null;
                  return (
                    <div className="DC-opResultado">
                      {/* (2026-11-11) ADVERTENCIA «posible carro sin planillar»
                          PRIMERO en pantalla (perfiles internos del portal):
                          el manifiesto vigente de la placa no declara ninguna
                          de las guías del viaje → la posición de Monitor puede
                          ser de OTRO despacho. El CLIENTE externo no ve nada
                          de Monitor, así que tampoco este aviso. Tampoco si el
                          manifiesto está Finalizado: no hay viaje en curso, no
                          tiene sentido hablar de carro sin planillar (y no se
                          ve NADA de Monitor). */}
                      {resultadoGuiaOp.vehiculo?.vehiculo?.coincide_guia === false
                        && String(resultadoGuiaOp.vehiculo.vehiculo.estado_viaje || '').trim().toLowerCase() !== 'finalizado'
                        && !ocultarMonitorSinCoincidencia(resultadoGuiaOp.vehiculo.vehiculo, datosUsuario?.perfil, esVisualizadorAdicional) && (
                        <p
                          className="DC-opVehiculoAviso"
                          title="Ninguna de las guías de este vehículo aparece en las remesas del manifiesto vigente de Monitor: la posición puede ser de otro despacho de la placa (p. ej. de otro cliente) y no del viaje de esta guía."
                        >
                          <FaExclamationTriangle aria-hidden /> Posible carro sin planillar
                        </p>
                      )}
                      {/* (2026-12-18, rediseño) RESUMEN en TRES bloques sobre
                          superficie neutra: Destino · Estado actual (+ETA) ·
                          Cumplimiento (OT ajustado | OT ácido en paralelo).
                          Solo presentación — los veredictos y textos largos
                          se calculan igual y viven en los title/tooltips. */}
                      <div className="DC-opResumen">
                        {/* B1 · Destino */}
                        <div className="DC-opBloque DC-opBloqueDest">
                          <span className="DC-opBloqueTitulo"><FaMapMarkerAlt aria-hidden /> Destino</span>
                          <span className="DC-opDestNombre">
                            {(d.NomDes || '—').toLowerCase().replace(/(^|[\s.])\p{L}/gu, (m: string) => m.toUpperCase())}
                          </span>
                          <div className="DC-opTags">
                            {ciudad && <span className="DC-opTag DC-opTagCiudad"><FaMapMarkerAlt size={11} aria-hidden /> {ciudad}</span>}
                            {resultadoGuiaOp.placa && (
                              <span className="DC-opTag DC-opTagPlaca" title="Vehículo que transportó la guía (TMS)">
                                <FaTruck size={11} aria-hidden /> {resultadoGuiaOp.placa}
                              </span>
                            )}
                            {d.quienrecibe && (
                              <span className="DC-opTag" title="Quien recibió la entrega">
                                <FaUserCheck size={11} aria-hidden /> {d.quienrecibe}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* B2 · Estado actual (protagonista) + ETA discreta */}
                        <div className="DC-opBloque DC-opBloqueEstado">
                          <span className="DC-opBloqueTitulo"><FaInfoCircle aria-hidden /> Estado actual</span>
                          <span className={`DC-opBadgeEstado ${esEntregada ? 'DC-opBadgeOk' : 'DC-opBadgeCurso'}`}>
                            {d.Estado || '—'}
                          </span>
                          {d.FecEst && (
                            <span className="DC-opBloqueSub">
                              {formatearFecha(String(d.FecEst).slice(0, 10)).replaceAll('-', '/')}
                            </span>
                          )}
                          {/* (2026-11-09) ETA del vehículo (API Monitor Mayasoft)
                              como etiqueta discreta bajo el estado; detalle
                              completo en el panel del vehículo de abajo.
                              (2026-11-11) Sin coincidencia de guías en el
                              manifiesto la ETA es de OTRO viaje: el CLIENTE
                              externo no la ve; tampoco con manifiesto
                              Finalizado (caso 801227068). */}
                          {resultadoGuiaOp.vehiculo?.ok && resultadoGuiaOp.vehiculo.existe
                            && resultadoGuiaOp.vehiculo.vehiculo?.eta_fecha
                            && String(resultadoGuiaOp.vehiculo.vehiculo.estado_viaje || '').trim().toLowerCase() !== 'finalizado'
                            && !ocultarMonitorSinCoincidencia(resultadoGuiaOp.vehiculo.vehiculo, datosUsuario?.perfil, esVisualizadorAdicional) && (() => {
                            const v = resultadoGuiaOp.vehiculo!.vehiculo!;
                            return (
                              <span
                                className="DC-opTag DC-opTagEta"
                                title="Hora estimada de llegada según el GPS del vehículo (API Monitor Mayasoft)"
                              >
                                <FaClock size={11} aria-hidden /> ETA {fechaMov(v.eta_fecha)}
                                {v.eta_distancia_km != null ? ` · ${v.eta_distancia_km} km` : ''}
                              </span>
                            );
                          })()}
                        </div>
                        {/* (2026-10-31) Veredicto OT de la guía — mismo cálculo
                            del informe (backend _calcular_ot_filas, lógica del
                            Excel real): en curso se juzga contra HOY y la
                            novedad (TMS o justificada) auto-cumple (morado). */}
                        {resultadoGuiaOp.ot && (() => {
                          const ot = resultadoGuiaOp.ot;
                          const fmt = (f: string) => f ? formatearFecha(f.slice(0, 10)).replaceAll('-', '/') : '';
                          const conNovedad = ot.cumple_novedad || resultadoGuiaOp.justificada;
                          // (2026-11-09) Cuando se juzgó contra la CITA, la fecha
                          // que se muestra es la cita REAL usada (manual de
                          // /CitasEntrega o agendada) — antes ponía la promesa.
                          const porCita = ot.origen_promesa === 'CITA';
                          const fechaRef = (porCita ? (ot.fecha_cita_usada || ot.fecha_promesa) : ot.fecha_promesa) as string | undefined;
                          const lblRef = porCita ? 'cita' : 'promesa';
                          let chip = 'No aplica', clase = 'DC-opChipOTSin', detalle = '';
                          if (ot.anulada) {
                            // (2026-11-10) ANULADA: el servicio se canceló —
                            // cuenta como cumplida («Con novedad»), con chip
                            // propio para no confundir con una novedad real.
                            chip = '⊘ Anulada';
                            clase = 'DC-opChipOTJust';
                            detalle = 'Guía anulada — cuenta como cumplida, no afecta el % OT en contra';
                          } else if (ot.devolucion_total) {
                            // (2026-11-11) DEVOLUCIÓN TOTAL (novedad del TMS):
                            // la carga volvió completa al remitente — mismo
                            // trato que la anulada, con chip propio.
                            chip = '↩ Devolución total';
                            clase = 'DC-opChipOTJust';
                            detalle = 'La carga se devolvió completa al remitente — cuenta como cumplida, no afecta el % OT en contra';
                          } else if (conNovedad) {
                            chip = '✔ Cumplido con novedad';
                            clase = 'DC-opChipOTJust';
                            detalle = ot.entregada
                              ? `Entregada el ${fmt(ot.fecha_entrega)} — cuenta como cumplida`
                              : 'En curso — cuenta como cumplida';
                          } else if (ot.pendiente) {
                            // (2026-11-10) En curso = «Pendientes»/«Pendientes
                            // vencidas»: fuera del % OT hasta que se entregue.
                            chip = ot.pendiente_vencida ? '🕒 Pendiente (vencida)' : '🕒 Pendiente';
                            clase = 'DC-opChipOTPend';
                            detalle = fechaRef
                              ? `${lblRef[0].toUpperCase()}${lblRef.slice(1)} ${fmt(fechaRef)}${ot.pendiente_vencida ? ' ya venció' : ' aún no vence'} — fuera del % OT mientras esté en curso`
                              : 'En curso sin fecha de entrega — fuera del % OT';
                          } else if (ot.ot === 1) {
                            chip = '✔ Cumplió';
                            clase = 'DC-opChipOTOk';
                            detalle = `Entrega ${fmt(ot.fecha_entrega)} ≤ ${lblRef} ${fmt(fechaRef || '')}`
                              + (ot.no_cumplio_cita
                                ? ` — llegó ${ot.hora_llegada || '—'} tras el cierre de la franja (informativo: cumple por día)`
                                : '');
                          } else if (ot.ot === 0 && ot.no_cumplio_cita) {
                            // (2026-12-18) El día de la cita pero DESPUÉS del
                            // cierre de la franja horaria — chip propio.
                            chip = '⏰ Fuera de tiempo';
                            clase = 'DC-opChipOTNoCita';
                            detalle = `Entregada ${fmt(ot.fecha_entrega)} tras el cierre de la franja${ot.hora_llegada ? ` (llegó ${ot.hora_llegada})` : ''}`;
                          } else if (ot.ot === 0) {
                            chip = '✘ No cumplió';
                            clase = 'DC-opChipOTNo';
                            detalle = `Entrega ${fmt(ot.fecha_entrega)} > ${lblRef} ${fmt(fechaRef || '')}`;
                          } else if (ot.entregada) {
                            detalle = 'Entregada sin fecha de promesa evaluable';
                          } else {
                            detalle = 'En curso sin promesa evaluable';
                          }
                          const title = [
                            'On Time: entrega vs cita/fecha promesa — misma regla del informe; las guías en curso son Pendientes y no cuentan en el % OT',
                            fechaRef ? `${porCita ? 'Cita' : 'Promesa'} ${fmt(fechaRef)}${ot.cita_manual ? ' (asignada manualmente)' : ''}` : null,
                            ot.fecha_promesa && !porCita ? `Promesa ${fmt(ot.fecha_promesa)} (${ot.origen_promesa === 'FALLBACK' ? 'fallback 12/8' : 'tabla de tiempos'})` : null,
                            ot.tipo_servicio ? `Tipo ${ot.tipo_servicio}${ot.ruta ? ` · ruta ${ot.ruta.toLowerCase()}` : ''}` : null,
                            ot.dias_habiles != null ? `${ot.dias_habiles} días hábiles hasta la entrega` : null,
                          ].filter(Boolean).join('\n');
                          // (2026-12-18) OT ÁCIDO — la Trazabilidad muestra los
                          // DOS veredictos: medición estricta contra la promesa
                          // de TARIFA (sin cita; la franja incumplida castiga).
                          // Solo si el backend manda los campos (degradación).
                          const tieneAcido = ot.ot_acido !== undefined || ot.fecha_promesa_tarifa !== undefined;
                          const fechaTarifa = ot.fecha_promesa_tarifa as string | undefined;
                          let chipA = 'No aplica', claseA = 'DC-opChipOTSin', detalleA = '';
                          if (ot.anulada) {
                            chipA = '⊘ Anulada'; claseA = 'DC-opChipOTJust';
                            detalleA = 'Guía anulada — cuenta como cumplida';
                          } else if (ot.devolucion_total) {
                            chipA = '↩ Devolución total'; claseA = 'DC-opChipOTJust';
                            detalleA = 'La carga se devolvió completa al remitente — cuenta como cumplida';
                          } else if (conNovedad) {
                            chipA = '✔ Cumplido con novedad'; claseA = 'DC-opChipOTJust';
                            detalleA = ot.entregada ? 'Cuenta como cumplida' : 'En curso — cuenta como cumplida';
                          } else if (ot.pendiente) {
                            chipA = ot.ot_acido_vencida ? '🕒 Pendiente (vencida)' : '🕒 Pendiente';
                            claseA = 'DC-opChipOTPend';
                            detalleA = fechaTarifa
                              ? `Promesa ${fmt(fechaTarifa)}${ot.ot_acido_vencida ? ' ya venció' : ' aún no vence'} — fuera del % mientras esté en curso`
                              : 'En curso — fuera del % OT';
                          } else if (ot.no_cumplio_cita) {
                            chipA = '⏰ Fuera de tiempo'; claseA = 'DC-opChipOTNoCita';
                            detalleA = `Llegó ${ot.hora_llegada || '—'} tras el cierre de la franja${ot.franja_cita ? ` (${ot.franja_cita})` : ''} — incumplimiento en el ácido`;
                          } else if (ot.ot_acido === 1) {
                            chipA = '✔ Cumplió'; claseA = 'DC-opChipOTOk';
                            detalleA = `Entrega ${fmt(ot.fecha_entrega)} ≤ promesa ${fmt(fechaTarifa || '')}`;
                          } else if (ot.ot_acido === 0) {
                            chipA = '✘ No cumplió'; claseA = 'DC-opChipOTNo';
                            detalleA = `Entrega ${fmt(ot.fecha_entrega)} > promesa ${fmt(fechaTarifa || '')}`;
                          } else if (ot.entregada) {
                            detalleA = 'Entregada sin promesa evaluable';
                          } else {
                            detalleA = 'En curso sin promesa evaluable';
                          }
                          // (2026-12-18) Etiqueta corta y variante de color de
                          // cada tarjeta (verde cumple / rojo incumple / neutro
                          // los demás) — reusa los chips ya calculados.
                          const corto = (c: string) => c.replace(/^[^\p{L}\p{N}]+\s*/u, '');
                          const variante = (cl: string) => cl.includes('OTOk') ? 'ok'
                            : (cl.includes('OTNo')) ? 'no'
                            : cl.includes('OTPend') ? 'pend'
                            : cl.includes('OTJust') ? 'just'
                            : 'sin';
                          // Retraso real vs la franja (si incumplió y hay horas).
                          const minHoraTxt = (t?: string) => {
                            const m = /^(\d{1,2}):(\d{2})/.exec(t || '');
                            return m ? +m[1] * 60 + +m[2] : null;
                          };
                          const finFranja = ot.franja_cita ? minHoraTxt(ot.franja_cita.split('–')[1] || '') : null;
                          const minLlegada = minHoraTxt(ot.hora_llegada);
                          const retrasoTxt = (ot.no_cumplio_cita && finFranja != null && minLlegada != null && minLlegada > finFranja)
                            ? (() => {
                                const r = minLlegada - finFranja;
                                const h = Math.floor(r / 60), mm = r % 60;
                                return h ? `${h} h${mm ? ` ${mm} min` : ''}` : `${mm} min`;
                              })()
                            : null;
                          return (
                            <div className="DC-opBloque DC-opBloqueOT">
                              <span className="DC-opBloqueTitulo"><FaCalendarCheck aria-hidden /> Cumplimiento de entrega</span>
                              {/* Fechas compartidas — UNA sola vez para los dos OT */}
                              <div className="DC-opOTDatos">
                                <span><b>Entrega:</b> {fmt(ot.fecha_entrega) || '—'}{ot.hora_llegada ? ` · ${ot.hora_llegada}` : ''}</span>
                                {fechaRef && <span><b>{porCita ? 'Cita:' : 'Promesa:'}</b> {fmt(fechaRef)}</span>}
                                {ot.franja_cita && <span><b>Franja:</b> {ot.franja_cita}</span>}
                                {retrasoTxt && <span className="DC-opOTRetraso" title={`Llegó ${ot.hora_llegada} tras el cierre de la franja (${ot.franja_cita})`}>+{retrasoTxt} tras la franja</span>}
                              </div>
                              <div className="DC-opOTPar">
                                <div
                                  className={`DC-opOTCard DC-opOTCard--${variante(clase)}`}
                                  title={`OT ajustado — ${detalle}\n(${title})`}
                                >
                                  <span className="DC-opOTCardLbl">OT ajustado</span>
                                  <span className="DC-opOTCardVal">{corto(chip)}</span>
                                  <span className="DC-opOTCardRef">{fechaRef ? (porCita ? 'juzgado por cita' : 'juzgado por promesa') : ''}</span>
                                </div>
                                {tieneAcido && (
                                  <div
                                    className={`DC-opOTCard DC-opOTCard--${variante(claseA)}`}
                                    title={`OT ácido — ${detalleA}\n(Promesa: fecha original del destino según la tabla de tiempos — emisión + días hábiles; el ácido ignora la cita y juzga contra esta fecha)`}
                                  >
                                    <span className="DC-opOTCardLbl">OT ácido</span>
                                    <span className="DC-opOTCardVal">{corto(chipA)}</span>
                                    <span className="DC-opOTCardRef">{fechaTarifa ? `juzgado por promesa ${fmt(fechaTarifa)}` : 'sin promesa evaluable'}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Línea de tiempo: la PROTAGONISTA del resultado */}
                      <h3 className="DC-opMovTitulo">🧭 Trayectoria de la guía</h3>
                      {movimientos.length > 0 ? (
                        esMovil ? (
                          /* MÓVIL: timeline VERTICAL — sin scroll horizontal:
                             puntos (cajas) a la izquierda, nombre + fecha a la
                             derecha, línea vertical continua; el último
                             (estado actual) destacado en verde. */
                          <ul className="DC-opTlVert">
                            {movimientos.map((m, i) => (
                              <li
                                key={i}
                                className={`DC-opTlV ${i === movimientos.length - 1 ? 'DC-opTlVActual' : ''}`}
                              >
                                <span className="DC-opTlVMarca" aria-hidden="true">
                                  <span className="DC-opTlCaja">📦</span>
                                </span>
                                <span className="DC-opTlVCuerpo">
                                  {/* (2026-11-25) Detalle largo → 3 líneas con
                                      «…» y TOCA para expandir el texto completo. */}
                                  <span
                                    className={`DC-opTlVTitulo${movAbierto === i ? ' DC-opTlAbierto' : ''}`}
                                    role="button"
                                    tabIndex={0}
                                    aria-expanded={movAbierto === i}
                                    title={m.DetalleMov || m.Tipo_Movimiento || undefined}
                                    onClick={() => alternarMov(i)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternarMov(i); }
                                    }}
                                  >
                                    {m.DetalleMov || m.Tipo_Movimiento || 'Movimiento'}
                                  </span>
                                  <span className="DC-opTlVFecha">{fechaMov(m.FecMov)}</span>
                                </span>
                              </li>
                            ))}
                          </ul>
                        ) : (
                          /* ESCRITORIO: tracking HORIZONTAL uniforme con scroll
                             interno si hay muchos eventos; último destacado. */
                          <>
                          <div className="DC-opTimeline" ref={tlRef}>
                            {movimientos.map((m, i) => (
                              <div
                                key={i}
                                className="DC-opTlPaso"
                              >
                                {/* (2026-11-25) Detalle largo → 2 líneas con «…»
                                    y CLIC para expandir (antes: clamp de 4 que
                                    cortaba feo a mitad de palabra). El title
                                    del hover conserva el texto completo. */}
                                <span
                                  className={`DC-opTlTitulo${movAbierto === i ? ' DC-opTlAbierto' : ''}`}
                                  role="button"
                                  tabIndex={0}
                                  aria-expanded={movAbierto === i}
                                  title={m.DetalleMov || m.Tipo_Movimiento || undefined}
                                  onClick={() => alternarMov(i)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); alternarMov(i); }
                                  }}
                                >
                                  {m.DetalleMov || m.Tipo_Movimiento || 'Movimiento'}
                                </span>
                                {/* La CAJA avanza sobre la línea: es el marcador
                                    del recorrido; la última es el estado actual. */}
                                <span className="DC-opTlMarca" aria-hidden="true">
                                  <span className="DC-opTlCaja">📦</span>
                                </span>
                                <span className="DC-opTlFecha">{fechaMov(m.FecMov)}</span>
                              </div>
                            ))}
                          </div>
                          {tlHayMas && (
                            <p className="DC-opTlHint" aria-hidden="true">← Desliza para ver el recorrido completo</p>
                          )}
                          </>
                        )
                      ) : (
                        <p className="DC-opSinMov">Sin movimientos registrados</p>
                      )}

                      <h3 className="DC-opMovTitulo">📄 Datos de la guía</h3>
                      <div className="DC-opGrid">
                        {campo('Guía', resultadoGuiaOp.guia)}
                        {campo('Cliente', d.Nombre_cliente)}
                        {campo('Servicio', d.Servicio)}
                        {campo('📦 Piezas', d.NumPie)}
                        {campo('Fecha envío', d.FecEnv ? formatearFecha(String(d.FecEnv).slice(0, 10)) : null)}
                        {campo('Origen', [d.NomRem, d.CiuRem].filter(Boolean).join(' · '))}
                      </div>
                      {/* (2026-11-02) Entrega digitalizada → soporte gráfico de
                          Siscore; cualquier otro estado → tracking en línea. */}
                      {urlEvidencia ? (
                        <a className="DC-opTracking" href={urlEvidencia} target="_blank" rel="noopener noreferrer" title={`Soporte de la entrega digitalizada (${resultadoGuiaOp.guia})`}>
                          🖼️ Evidencia de entrega digitalizada
                        </a>
                      ) : resultadoGuiaOp.tracking_url && (
                        <a className="DC-opTracking" href={resultadoGuiaOp.tracking_url} target="_blank" rel="noopener noreferrer">
                          🔗 Seguimiento en línea
                        </a>
                      )}
                      {/* (2026-11-09; movida 2026-11-11 a pedido del usuario
                          para que salga ANTES del mapa) CITA DE ENTREGA
                          asignada manualmente (/CitasEntrega, Mongo): fecha
                          vigente (la que se usó para el veredicto OT de
                          arriba) + franja + quién la asignó; las re-agendas
                          anteriores quedan listadas abajo. */}
                      {resultadoGuiaOp.cita_entrega && (() => {
                        const ce = resultadoGuiaOp.cita_entrega;
                        return (
                          <div className="DC-opCitaEntrega">
                            <span className="DC-opCitaEntregaTitulo">
                              📅 Cita de entrega: {formatearFecha(ce.fecha)}
                              {ce.hora_inicio && ce.hora_fin ? ` · ${ce.hora_inicio}–${ce.hora_fin}` : ''}
                            </span>
                            <span className="DC-opCitaEntregaTexto">
                              Franja en la que el cliente puede recibir — es la fecha con la que se evaluó el On Time.
                            </span>
                            {(ce.nombre || ce.fecha_asignada) && (
                              <span className="DC-opCitaEntregaPor">
                                Asignada por: {ce.nombre || '—'}
                                {ce.fecha_asignada ? ` · ${formatearFecha(String(ce.fecha_asignada).slice(0, 10))}` : ''}
                              </span>
                            )}
                            {Array.isArray(ce.anteriores) && ce.anteriores.length > 0 && (
                              <details className="DC-opCitaEntregaHist">
                                <summary>Citas anteriores ({ce.anteriores.length}) · de la más reciente a la más antigua</summary>
                                <ul>
                                  {ce.anteriores.map((a: {
                                    previo?: { fecha?: string; hora_inicio?: string; hora_fin?: string };
                                    nuevo?: { fecha?: string; hora_inicio?: string; hora_fin?: string };
                                    nombre?: string; cambiada?: string;
                                  }, i: number) => (
                                    <li key={i}>
                                      {a.nuevo?.fecha
                                        ? `Cambió a ${formatearFecha(a.nuevo.fecha)}${a.nuevo.hora_inicio && a.nuevo.hora_fin ? ` · ${a.nuevo.hora_inicio}–${a.nuevo.hora_fin}` : ''}`
                                        : (a.previo?.fecha ? `Cita ${formatearFecha(a.previo.fecha)}` : 'Cita anterior')}
                                      {a.previo?.fecha && a.nuevo?.fecha ? ` (antes ${formatearFecha(a.previo.fecha)})` : ''}
                                      {a.nombre ? ` — ${a.nombre}` : ''}
                                      {a.cambiada ? ` · ${formatearFecha(String(a.cambiada).slice(0, 10))}` : ''}
                                    </li>
                                  ))}
                                </ul>
                              </details>
                            )}
                          </div>
                        );
                      })()}
                      {/* (2026-11-09) UBICACIÓN DEL VEHÍCULO (API Monitor de
                          Mayasoft): el backend la adjunta SOLO en guías no
                          entregadas con placa — última posición GPS del
                          despacho vigente de esa placa + mapa embebido. */}
                      {resultadoGuiaOp.vehiculo?.ok && resultadoGuiaOp.vehiculo.existe && resultadoGuiaOp.vehiculo.vehiculo
                        // (2026-11-11) Sin coincidencia de guías en el
                        // manifiesto de Monitor (coincide_guia=false): el
                        // CLIENTE externo NO ve el panel — la posición es de
                        // otro viaje de la placa, mostrarla confundiría. Los
                        // perfiles internos del portal (ADMIN/VISUALIZADOR/
                        // ANALISTA) sí lo ven, con el aviso «posible carro
                        // sin planillar».
                        && !ocultarMonitorSinCoincidencia(resultadoGuiaOp.vehiculo.vehiculo, datosUsuario?.perfil, esVisualizadorAdicional)
                        // (2026-11-11, caso 801227068) Manifiesto FINALIZADO:
                        // no se ve NADA de Monitor — la placa no tiene viaje
                        // en curso y la posición/ETA son de un despacho que ya
                        // terminó (podría ser de hace meses).
                        && String(resultadoGuiaOp.vehiculo.vehiculo.estado_viaje || '').trim().toLowerCase() !== 'finalizado' && (() => {
                        const vh = resultadoGuiaOp.vehiculo.vehiculo;
                        const tieneCoordenadas = typeof vh.lat === 'number' && typeof vh.lng === 'number';
                        const mapsUrl = `https://www.google.com/maps?q=${vh.lat},${vh.lng}`;
                        return (
                          <div className="DC-opVehiculo">
                            <span className="DC-opVehiculoTitulo">
                              🚛 Ubicación del vehículo{vh.placa ? ` · ${vh.placa}` : ''}
                            </span>
                            {/* (2026-11-11) El aviso «posible carro sin planillar»
                                se muestra PRIMERO en pantalla (top del
                                resultado), no aquí dentro. */}
                            {vh.ubicacion && <p className="DC-opVehiculoTexto">{vh.ubicacion}</p>}
                            <div className="DC-opVehiculoChips">
                              {vh.velocidad != null && <span className="DC-opVehiculoChip">⏱ {vh.velocidad} km/h</span>}
                              {vh.estado_gps && (
                                <span className="DC-opVehiculoChip">
                                  {vh.estado_gps === 'stopped' ? '🅿️ Detenido' : vh.estado_gps === 'moving' ? '▶️ En movimiento' : vh.estado_gps}
                                </span>
                              )}
                              {vh.estado_viaje && <span className="DC-opVehiculoChip">🛣️ {vh.estado_viaje}</span>}
                              {vh.manifiesto && <span className="DC-opVehiculoChip">Manifiesto {vh.manifiesto}</span>}
                              {vh.conductor && <span className="DC-opVehiculoChip">👤 {vh.conductor}</span>}
                            </div>
                            {(vh.fecha_reporte_gps || vh.eta_fecha) && (
                              <span className="DC-opVehiculoPor">
                                {vh.fecha_reporte_gps ? `Reporte GPS: ${fechaMov(vh.fecha_reporte_gps)}` : ''}
                                {vh.fecha_reporte_gps && vh.eta_fecha ? ' · ' : ''}
                                {vh.eta_fecha
                                  ? `ETA: ${fechaMov(vh.eta_fecha)}${vh.eta_distancia_km != null ? ` (${vh.eta_distancia_km} km)` : ''}`
                                  : ''}
                              </span>
                            )}
                            {tieneCoordenadas && (
                              <>
                                <iframe
                                  className="DC-opVehiculoMapa"
                                  src={`https://maps.google.com/maps?q=${vh.lat},${vh.lng}&z=13&output=embed`}
                                  title="Ubicación del vehículo"
                                  loading="lazy"
                                  referrerPolicy="no-referrer-when-downgrade"
                                />
                                <a className="DC-opTracking" href={mapsUrl} target="_blank" rel="noopener noreferrer">
                                  🗺️ Ver en Google Maps
                                </a>
                              </>
                            )}
                          </div>
                        );
                      })()}
                      {/* (2026-10-30; 2026-11-02 a pedido del usuario, antes
                          iba al final) Novedad JUSTIFICADA de la guía (Mongo,
                          /NovedadesOT): panel morado con causal, justificación
                          y quién la registró — tras los links, ANTES de las
                          guías compañeras. */}
                      {resultadoGuiaOp.justificada && (
                        <div className="DC-opJustificada">
                          <span className="DC-opJustificadaTitulo">
                            🚧 {resultadoGuiaOp.justificada.causal}
                          </span>
                          {resultadoGuiaOp.justificada.justificacion && (
                            <p className="DC-opJustificadaTexto">{resultadoGuiaOp.justificada.justificacion}</p>
                          )}
                          {(resultadoGuiaOp.justificada.nombre || resultadoGuiaOp.justificada.fecha) && (
                            <span className="DC-opJustificadaPor">
                              Registró: {resultadoGuiaOp.justificada.nombre || '—'}
                              {resultadoGuiaOp.justificada.fecha ? ` · ${formatearFecha(String(resultadoGuiaOp.justificada.fecha).slice(0, 10))}` : ''}
                            </span>
                          )}
                        </div>
                      )}
                      {/* (2026-11-09) CITA DE ENTREGA asignada manualmente —
                          MOVIDA (2026-11-11) para que aparezca ANTES del mapa
                          del vehículo: ver el bloque junto al panel 🚛. */}
                      {/* Otras guías del mismo vehículo emitidas el mismo
                          día (remesa compañera, solo visible en el TMS).
                          Tocar una la consulta. */}
                      {resultadoGuiaOp.placa && resultadoGuiaOp.misma_placa?.length > 0 && (
                        <div className="DC-opCompaneras">
                          <h3 className="DC-opMovTitulo">🚛 Otras guías del vehículo {resultadoGuiaOp.placa}</h3>
                          <p className="DC-opCompanerasSub">Emitidas el mismo día — viajaron en la misma remesa</p>
                          <div className="DC-opCompanerasLista">
                            {resultadoGuiaOp.misma_placa.map((cp: { guia: string; destinatario?: string; ciudad_destino?: string; estado?: string | null }) => (
                              <button
                                type="button"
                                key={cp.guia}
                                className="DC-opCompanera"
                                onClick={() => { setInputGuiaOp(cp.guia); consultarGuiaSiscore(cp.guia); }}
                                title="Consultar esta guía"
                              >
                                <span className="DC-opCompaneraGuia">{cp.guia}</span>
                                <span className="DC-opCompaneraDest">
                                  {cp.destinatario || '—'}{cp.ciudad_destino ? ` · ${cp.ciudad_destino}` : ''}
                                </span>
                                {cp.estado
                                  ? <span className={`DC-guiaChip ${claseChipEstado(cp.estado)}`}>{cp.estado}</span>
                                  : <span className="DC-opCompaneraDest">—</span>}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* (2026-10-30) Gauge tipo velocímetro del OT — lo PRIMERO del
                portal de clientes: % de cumplimiento del alcance visible (el
                día en zoom si lo hay; si no, el período filtrado). Arco con
                color por umbral (≥90 verde / ≥75 ámbar / <75 rojo) y cifra
                central con el detalle cumplidas/evaluables. */}
            {modoExterno && pestanaPortal === 'gerenciales' && (cargandoGuias ? (
              <div className="DC-portalGrid">
                <SkeletonTacometro />
                <SkeletonGrafico bajo />
              </div>
            ) : (
              <div className="DC-portalGrid">
              <div className="IG-graficoContainer DC-gaugeCard">
                <div className="IG-graficoHeader">
                  <div className="IG-graficoTituloWrap">
                    <h2 className="IG-graficoTitulo">
                      🎯 On Time
                      <span className="IG-graficoBadge DC-badgeRango">{gaugeOT.alcance}</span>
                    </h2>
                  </div>
                </div>
                <div className="DC-gaugeWrap">
                  <TacometroOT pct={gaugeOT.pct} />
                  <p className="DC-gaugeSub">
                    {gaugeOT.evaluables
                      ? `${formatearEntero(gaugeOT.cumplidas ?? 0)} de ${formatearEntero(gaugeOT.evaluables)} guías cumplidas`
                      : 'sin guías evaluables'}
                  </p>
                </div>
            </div>
              {graficoOTMeta()}
              </div>
            ))}

            {/* Cantidad de cajas — misma lógica/look que el gráfico de cajas por
                etapa de Costo de Operación, pero acotado a este cliente y a la
                media milla (pedidos_completados). Toggle Mensual/Diario propio.
                Oculto en modoExterno (portal de clientes). */}
            {!modoExterno && (
            <div className="IG-graficoContainer">
              {dataCajas.some(d => d.cajas > 0) ? (
                <>
                  <div className="IG-graficoHeader">
                    <div className="IG-graficoTituloWrap">
                      <h2 className="IG-graficoTitulo">
                        📦 Cantidad de cajas
                        <span className="IG-graficoBadge">{vistaCajas === 'diaria' ? 'Diario' : 'Mensual'}</span>
                        {diasSobreMedia && (
                          <span className="DC-badgeSobreMedia" title="Días con cajas por encima de la media del período visible">
                            {diasSobreMedia.pct}% días &gt; media ({diasSobreMedia.encima}/{diasSobreMedia.total})
                          </span>
                        )}
                      </h2>
                    </div>
                    <div className="IG-graficoAcciones">
                      <div className="IG-toggleGrupo" role="group" aria-label="Vista del gráfico">
                        <button className={`IG-toggleBtn ${vistaCajas === 'mensual' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => setVistaCajas('mensual')}>Mensual</button>
                        <button className={`IG-toggleBtn ${vistaCajas === 'diaria' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => setVistaCajas('diaria')}>Diario</button>
                      </div>
                    </div>
                  </div>
                  {/* <p className="IG-graficoSub">
                    <span style={{ color: COLOR_CAJAS }}>●</span> <b>Cajas despachadas</b> (media milla)
                  </p> */}
                  <div className={`DC-chartWrap ${primeraCarga ? 'DC-chartWrapPrimera' : ''}`} style={{ width: '100%', height: 420 }}>
                    <ResponsiveContainer width="100%" height={420}>
                      <ComposedChart data={dataCajas} margin={{ top: 20, right: 20, left: 20, bottom: 46 }}>
                        <defs>
                          {/* Gradiente del área: rojo por encima de la media, azul por debajo */}
                          <linearGradient id="gradCajasMedia" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#ef4444" stopOpacity={0.95} />
                            <stop offset={`${(mediaDiaria?.corte ?? 0.5) * 100}%`} stopColor="#ef4444" stopOpacity={0.95} />
                            <stop offset={`${(mediaDiaria?.corte ?? 0.5) * 100}%`} stopColor="#3b82f6" stopOpacity={0.95} />
                            <stop offset="100%" stopColor="#3b82f6" stopOpacity={0.95} />
                          </linearGradient>
                          {/* Neón: filtro glow reutilizable por la línea y el activeDot */}
                          <filter id="glowNeon" x="-50%" y="-50%" width="200%" height="200%">
                            <feGaussianBlur stdDeviation="3" result="blur" />
                            <feMerge>
                              <feMergeNode in="blur" />
                              <feMergeNode in="SourceGraphic" />
                            </feMerge>
                          </filter>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" className="DC-gridArcade" />
                        {/* padding: el primer/último punto no quedan pegados al eje Y.
                            Ticks verticales: los meses/días ya no se solapan ni se
            ahorra el interval que saltaba etiquetas. */}
                        {/* Eje X jerárquico estilo Excel (vista diaria): días arriba,
                            mes centrado bajo sus días y año abajo. La vista mensual
                            conserva su eje de categorías original. */}
                        {ejeDiario ? (
                          <>
                            <XAxis
                              type="number"
                              dataKey="ts"
                              domain={ejeDiario.dominio}
                              ticks={ejeDiario.ticksDias}
                              tickFormatter={ejeDiario.formatoDia}
                              interval={0}
                              height={24}
                              tick={{ fontSize: 11 }}
                              axisLine={{ stroke: '#94a3b8' }}
                              tickLine={false}
                              padding={{ left: 30, right: 30 }}
                              allowDecimals={false}
                            />
                            {/* Bandas de mes/año con bordes de celda (estilo tabla
                                dinámica de Excel) bajo la fila de días */}
                            <Customized component={renderBandaMeses} />
                          </>
                        ) : (
                          <XAxis
                            dataKey="periodo"
                            tickFormatter={formatoEje}
                            interval={0}
                            angle={-90}
                            textAnchor="end"
                            height={70}
                            tick={{ fontSize: 11 }}
                            padding={{ left: 30, right: 30 }}
                          />
                        )}
                        <YAxis tickFormatter={(v) => formatearEntero(v)} width={70} />
                        {/* Crosshair neón: la vertical glow sigue el mouse */}
                        <Tooltip content={tooltipCajas} cursor={{ stroke: '#6366f1', strokeWidth: 1.5, strokeDasharray: '4 4', className: 'DC-crosshairArcade' }} />
                        {/* Área entre la curva y la media — roja por encima, azul por debajo */}
                        {vistaCajas === 'diaria' && mediaDiaria !== null && (
                          <Area
                            type="monotone"
                            dataKey="cajas"
                            stroke="none"
                            fill="url(#gradCajasMedia)"
                            baseValue={mediaDiaria.media}
                            isAnimationActive={false}
                            name="Cajas"
                            legendType="none"
                          />
                        )}
                        {/* Media de los días visibles — solo en vista diaria */}
                        {vistaCajas === 'diaria' && mediaDiaria !== null && (
                          <ReferenceLine
                            y={mediaDiaria.media}
                            stroke="#64748b"
                            strokeDasharray="6 4"
                            strokeWidth={1.5}
                            label={{
                              value: `Media: ${formatearEntero(Math.round(mediaDiaria.media))}`,
                              position: 'insideTopRight',
                              fill: '#64748b',
                              fontSize: 11,
                              fontWeight: 700,
                            }}
                          />
                        )}
                        <Line
                          type="monotone"
                          dataKey="cajas"
                          stroke={COLOR_CAJAS}
                          strokeWidth={2.5}
                          name="Cajas"
                          dot={{ r: 3, fill: '#fff', stroke: COLOR_CAJAS, strokeWidth: 2 }}
                          activeDot={{ r: 6, fill: COLOR_CAJAS, stroke: '#fff', strokeWidth: 2, filter: 'url(#glowNeon)', className: 'DC-activeDotArcade' }}
                          /* El trazo se anima SOLO la primera vez. Después de eso
                             NO se desactiva la animación (el flip de la prop
                             remueve el path y produce un salto brusco a mitad
                             del trazo): se deja activa con duración ~0, así los
                             "Filtrar" posteriores aparecen directos. */
                          isAnimationActive
                          animationDuration={primeraCarga ? 1600 : 1}
                          animationEasing="ease-out"
                          filter="url(#glowNeon)"
                          onAnimationEnd={() => setPrimeraCarga(false)}
                        >
                          {/* Etiquetas verticales adaptativas (pico→arriba, valle→abajo).
                              Sin animación propia: la Line anima y estas la siguen. */}
                          <LabelList dataKey="cajas" content={renderEtiquetaCajas} />
                        </Line>
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </>
              ) : (
                <div className="IG-sinDatos"><p>No hay datos de cajas para el período seleccionado</p></div>
              )}
            </div>
            )}

            {/* 🎯 On Time por período — mismo chrome/toggle que el gráfico de
                cajas. Carga junto con la data (mismo fetch del informe de
                guías); mientras consulta muestra su skeleton. Barras apiladas
                por FECHA DE EMISIÓN con la división real de estados del TMS
                (SEGMENTOS_OT): ENTREGADO partido en cumplieron/no cumplieron
                + En distribución / Tránsito / Pendiente / Con novedad / Sin
                info. */}
            {(!modoExterno || pestanaPortal === 'gerenciales') && (cargandoGuias ? (
              <div className="DC-otDualGrid">
                <SkeletonGrafico bajo />
                <SkeletonGrafico bajo />
              </div>
            ) : (
              /* (2026-12-18) Los DOS gráficos de On Time lado a lado en
                 pantallas grandes (≥1200px, DC-otDualGrid) y apilados abajo;
                 la fecha que bucketea cada uno viaja en SU título. */
              <div className="DC-otDualGrid">
              <div className="IG-graficoContainer">
                {dataOT.length > 0 ? (
                  <>
                    <div className="IG-graficoHeader">
                      <div className="IG-graficoTituloWrap">
                        <h2 className="IG-graficoTitulo">
                          🎯 On Time por período · Fecha despacho
                          <span className="IG-graficoBadge">{diaOT ? 'Día' : vistaOT === 'diaria' ? 'Diario' : 'Mensual'}</span>
                          <span className="IG-graficoBadge DC-badgeRango">{rangoFiltros}</span>
                        </h2>
                      </div>
                      <div className="IG-graficoAcciones">
                        <button
                          className="DC-botonExcelOT"
                          onClick={exportarOTExcel}
                          disabled={exportandoOT}
                          title="Descarga Excel: resumen On Time de la vista activa + base de guías del filtro vigente (año/mes/cliente)"
                        >
                          <span className="DC-iconoExcel" aria-hidden="true">X</span>
                          {exportandoOT ? 'Generando…' : 'Excel'}
                        </button>
                        <div className="IG-toggleGrupo" role="group" aria-label="Vista On Time">
                          <button className={`IG-toggleBtn ${vistaOT === 'mensual' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => alternarVistaOT('mensual')}>Mensual</button>
                          <button className={`IG-toggleBtn ${vistaOT === 'diaria' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => alternarVistaOT('diaria')}>Diario</button>
                        </div>
                      </div>
                    </div>
                    {/* Leyenda interactiva COMPARTIDA con el gemelo: filtrar
                        acá filtra el otro gráfico (y ciudad/destinatario). */}
                    {renderLeyendaOT(
                      'despacho',
                      segSelOT.size > 0
                        ? 'El filtro de estados aplica a ambos gráficos y ciudad/destinatario'
                        : diaOT && diaCampoOT === 'emision' && bucketDiaOT
                        ? 'Toca una barra para ver sus guías'
                        : diaOT
                        ? 'Día fijado en el gemelo (fecha promesa): estas son sus guías por despacho'
                        : vistaOT === 'mensual'
                          ? 'Toca una barra para ver sus días'
                          : 'Toca un día para ver su detalle'
                    )}
                    {/* key por vista/filtros aplicados (incluido el sub-grupo y
                        el zoom de día): al cambiar (vista, clic en barra, migas)
                        se re-monta y entra con la animación DC-swapOT
                        (fade+slide) + barras creciendo. */}
                    <div className="DC-scrollOT">
                    <div
                      key={`${vistaOT}-${diaOT ?? ''}-${[...segSelOT].sort().join(',')}|${filtrosAplicados.anios.join(',')}|${filtrosAplicados.meses.join(',')}|${grupoAplicado ?? ''}`}
                      className="DC-swapOT"
                      style={{ width: '100%', height: 320, minWidth: diaOT && diaCampoOT === 'emision' ? undefined : anchoMinOT(dataOTVis.length) }}
                    >
                      {diaOT && diaCampoOT === 'emision' && bucketDiaOT ? (
                        /* Zoom de día: barras HORIZONTALES, una por segmento
                           >0 del día (mismo orden y color de la pila). Clic en
                           una barra → tabla de detalle con las guías de ese
                           día+segmento (clic en la activa la cierra). */
                        <ResponsiveContainer width="100%" height={320}>
                          <BarChart
                            data={segmentosDiaOT}
                            layout="vertical"
                            margin={{ top: 16, right: 48, left: 16, bottom: 8 }}
                            style={{ cursor: 'pointer' }}
                          >
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis
                              type="number"
                              allowDecimals={false}
                              tickFormatter={(v: number) => formatearEntero(v)}
                              tick={{ fontSize: 11 }}
                            />
                            <YAxis
                              type="category"
                              dataKey="etiqueta"
                              width={130}
                              /* (2026-11-10) Etiquetas CLICABLES: abren el mismo
                                  detalle que tocar la barra (la barra puede ser
                                  demasiado angosta con pocas guías). */
                              tick={tickSegmentoDia}
                              interval={0}
                            />
                            {/* Sin tooltip en móvil (mismo criterio que la pila):
                                el tap abre el detalle de guías directamente. */}
                            {!esMovil && (
                            <Tooltip
                              content={(props: any) => {
                                if (!props.active || !props.payload?.length) return null;
                                const s = props.payload[0].payload as { etiqueta: string; cantidad: number };
                                const pctDia = bucketDiaOT.total > 0 ? Math.round((s.cantidad / bucketDiaOT.total) * 100) : null;
                                const pct = pctOT(bucketDiaOT);
                                return (
                                  <div className="IG-tooltipSerie">
                                    <p className="IG-tooltipSerieFecha">
                                      {format(parseISO(diaOT), "d 'de' MMMM yyyy", { locale: es })} <span style={{ color: '#8aa0b8' }}>(emisión)</span>
                                    </p>
                                    <p><b>{s.etiqueta}</b>: {formatearEntero(s.cantidad)}{pctDia != null ? ` (${pctDia}% del día)` : ''}</p>
                                    <p className="IG-tooltipSerieSub">
                                      Guías del día: {formatearEntero(bucketDiaOT.total)} · % OT: {pct ?? '—'}
                                    </p>
                                  </div>
                                );
                              }}
                              cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }}
                            />
                            )}
                            <Bar
                              dataKey="cantidad"
                              name="Guías"
                              radius={[0, 4, 4, 0]}
                              onClick={(data: any) => abrirDetalleSegmento(String(data?.payload?.etiqueta ?? ''))}
                              isAnimationActive={ANIM_BARRAS.isAnimationActive}
                              animationDuration={ANIM_BARRAS.animationDuration}
                              animationEasing={ANIM_BARRAS.animationEasing}
                            >
                              {segmentosDiaOT.map(s => (
                                <Cell key={s.etiqueta} fill={s.color} />
                              ))}
                              <LabelList
                                dataKey="cantidad"
                                position="right"
                                offset={8}
                                formatter={(v: number) => (v > 0 ? `${v}` : '')}
                                style={{ fill: '#0f1928', fontSize: 11, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <ResponsiveContainer width="100%" height={320}>
                          <BarChart
                            data={dataOTVis}
                            margin={{ top: vistaOT === 'diaria' ? 34 : 24, right: 20, left: 20, bottom: 10 }}
                            onClick={clicBarraOT}
                            style={{ cursor: 'pointer' }}
                          >
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="periodo"
                            tickFormatter={(v: string) => {
                              try {
                                return vistaOT === 'diaria'
                                  ? format(parseISO(v), 'd MMM', { locale: es })
                                  : format(parseISO(v + '-01'), 'MMM yy', { locale: es });
                              } catch { return v; }
                            }}
                            tick={{ fontSize: 11 }}
                            angle={vistaOT === 'diaria' ? -90 : 0}
                            textAnchor={vistaOT === 'diaria' ? 'end' : 'middle'}
                            height={vistaOT === 'diaria' ? 60 : 30}
                          />
                          <YAxis tickFormatter={(v: number) => formatearEntero(v)} width={60} allowDecimals={false} />
                          {/* (2026-10-30) Sin tooltip en móvil: al deslizar el
                              dedo para hacer el scroll horizontal recharts
                              disparaba el tooltip barra por barra. El detalle
                              sigue disponible con el tap (zoom de día). */}
                          {!esMovil && <Tooltip content={tooltipOT} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />}
                          {segActivosOT.map((s, i) => (
                            <Bar
                              key={s.clave}
                              dataKey={s.clave as string}
                              name={s.etiqueta}
                              stackId="ot"
                              fill={s.color}
                              /* (2026-12-18) Clic en el SEGMENTO: abre directo el
                                 detalle (vista diaria) — la barra del día aún
                                 dispara clicBarraOT (zoom), es idempotente. */
                              onClick={(d: any) => clicSegmentoOT(s.etiqueta, d)}
                              isAnimationActive={ANIM_BARRAS.isAnimationActive}
                              animationDuration={ANIM_BARRAS.animationDuration}
                              animationEasing={ANIM_BARRAS.animationEasing}
                            >
                              {i === segActivosOT.length - 1 && (
                                vistaOT === 'diaria' ? (
                                  <LabelList dataKey="totalSel" content={etiquetaTotalDiarioOT} />
                                ) : (
                                  <LabelList
                                    dataKey="totalSel"
                                    position="top"
                                    offset={10}
                                    formatter={(v: number) => (v > 0 ? `${v}` : '')}
                                    style={{ fill: '#0f1928', fontSize: 10, fontWeight: 700 }}
                                  />
                                )
                              )}
                            </Bar>
                          ))}
                        </BarChart>
                      </ResponsiveContainer>
                      )}
                    </div>
                    </div>

                    {/* Detalle del día (2026-10-30): tabla con las guías del
                        día + segmento cuya barra se clicó — misma info que el
                        informe (chips de estado/OT/novedad) + export Excel de
                        SOLO esas filas. Clic en la barra activa o ✕ la cierra. */}
                    {diaOT && bucketDiaOT && detalleSegOT && (() => {
                      const seg = segmentosOTVista.find(s => s.clave === detalleSegOT)!;
                      return (
                        /* Modal del detalle del día: overlay + tarjeta centrada
                           (cierre con ✕, clic en el fondo o Escape). */
                        <div className="DC-modalFondo" onClick={() => setDetalleSegOT(null)}>
                        <div
                          className="DC-modalCard DC-detalleDia"
                          role="dialog"
                          aria-modal="true"
                          aria-label={`Detalle del día: ${seg.etiqueta}`}
                          onClick={e => e.stopPropagation()}
                        >
                          <div className="DC-detalleDiaHeader">
                            <h3 className="DC-detalleDiaTitulo">
                              <span className="IG-tooltipEtapa" style={{ background: seg.color }} />
                              {seg.etiqueta} · {format(parseISO(diaOT), "d 'de' MMMM yyyy", { locale: es })}
                              {diaCampoOT === 'promesa' && <span style={{ color: '#8aa0b8', fontWeight: 400 }}> (fecha promesa)</span>}
                              <span className="DC-detalleDiaN">
                                {cargandoDetalleOT ? 'cargando…' : `${formatearEntero(filasDetalleDia.length)} guías`}
                              </span>
                            </h3>
                            <div className="DC-detalleDiaAcciones">
                              <button
                                className="DC-botonExcelOT"
                                onClick={exportarDetalleDia}
                                disabled={!filasDetalleDia.length}
                                title="Descargar estas guías en Excel (mismas columnas que el informe)"
                              >
                                <span className="DC-iconoExcel" aria-hidden="true">X</span> Excel
                              </button>
                              <button className="DC-detalleDiaCerrar" onClick={() => setDetalleSegOT(null)} title="Cerrar el detalle">
                                ✕
                              </button>
                            </div>
                          </div>
                          {!cargandoDetalleOT && (
                            filasDetalleDia.length === 0 ? (
                              <div className="IG-sinDatos"><p>No hay guías en este segmento para el día</p></div>
                            ) : (
                              <div className="DC-detalleDiaTabla">
                                <table className="IG-tabla">
                                  <thead>
                                    <tr>
                                      <th>Guía</th>
                                      <th>Destino</th>
                                      <th>Destinatario</th>
                                      <th>F. Emisión</th>
                                      <th>Estado</th>
                                      <th>F. Entrega</th>
                                      <th title="Hora de llegada del vehículo (columna « Hora  Llegada » del informe TMS)">H. llegada</th>
                                      <th title="Fecha límite: la de CITA si es válida; si no, emisión + promesa del destino (días hábiles)">F. Promesa</th>
                                      <th title="Franja horaria de la cita manual con la que SE JUZGÓ (gabela de 3h ya aplicada si inicio = fin); vacío si la cita no tiene franja">Franja cita</th>
                                      {/* (2026-12-21) «Días háb.» fuera a pedido del área. */}
                                      <th title="Días ORIGINALES del destino con que se armó la fecha de promesa (informativo: cuando gana la cita, la promesa se sobreescribe pero este valor conserva los días base)">Lead time</th>
                                      <th title="1 = entregada dentro de la fecha promesa; 0 = tarde; 🕒 = en curso (pendiente, no cuenta en el % OT); — = no evaluable">OT</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {filasDetalleDia.map(f => (
                                      <tr key={f.guia}>
                                        {/* (2026-11-10) Guía clicable: abre la
                                            Trazabilidad del portal en una
                                            pestaña nueva con esa guía (solo
                                            modoExterno — el dashboard interno
                                            no tiene pestañas). */}
                                        <td className="DC-guiaCeldaNum">{celdaGuiaTraza(f.guia)}</td>
                                        <td className="DC-guiaCeldaDest">{f.ciudad_destino || '—'}</td>
                                        <td className="DC-guiaCeldaDest">{f.destinatario ?? '—'}</td>
                                        <td>{formatearFecha(f.fecha_emision).replaceAll('-', '/')}</td>
                                        <td>
                                          {f.novedad ? (
                                            <span
                                              className="DC-guiaChip DC-guiaChipJustificada"
                                              title={`Novedad reportada — causal: ${f.novedad.causal}. ${f.novedad.justificacion}${f.novedad.nombre || f.novedad.usuario ? ` (registró: ${f.novedad.nombre || f.novedad.usuario})` : ''}`}
                                            >
                                              💬 {f.novedad.causal}
                                            </span>
                                          ) : f.estado ? (
                                            <span className={`DC-guiaChip ${claseChipEstado(f.estado)}`}>{f.estado}</span>
                                          ) : (
                                            <span title={`Estado original del TMS: ${f.estado_crudo || '(vacío)'}`}>—</span>
                                          )}
                                        </td>
                                        <td>{formatearFecha(f.fecha_entrega).replaceAll('-', '/')}</td>
                                        <td className="DC-guiaCeldaNum">{f.hora_llegada ?? '—'}</td>
                                        <td>
                                          {f.fecha_promesa
                                            ? <span title={f.origen_promesa === 'CITA' ? 'Promesa: fecha de cita' : 'Promesa: emisión + días del destino (hábiles)'}>
                                                {formatearFecha(f.fecha_promesa).replaceAll('-', '/')}
                                                {f.origen_promesa === 'CITA' && <span className="DC-guiaOrigPromesa DC-guiaOrigPromesaCita"> cita</span>}
                                              </span>
                                            : '—'}
                                        </td>
                                        <td className="DC-guiaCeldaNum">{f.franja_cita ?? '—'}</td>
                                        <td className="DC-guiaCeldaNum">{f.dias_promesa ?? '—'}</td>
                                        <td>{chipOTFila(f)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )
                          )}
                        </div>
                        </div>
                      );
                    })()}
                  </>
                ) : (
                  <div className="IG-sinDatos">
                    <p>No hay guías evaluables On Time para el período seleccionado</p>
                  </div>
                )}
              </div>

              {/* (2026-12-18) 🎯 On Time por período — GEMELO por FECHA DE PROMESA:
                  mismas barras apiladas y segmentos, pero cada guía se ubica en
                  la fecha CONTRA LA QUE SE JUZGÓ (cita si la hay, si no la
                  promesa de tarifa/fallback). Comparte el filtro de leyenda del
                  gráfico de la izquierda.
                  (2026-12-19) MISMOS CLICS que su hermano: barra mensual →
                  aplica el filtro de mes; barra/segmento diario → zoom de día
                  (barras horizontales + modal, día con origen 'promesa'). El
                  día es UNO compartido: si el zoom nació en el despacho, este
                  gráfico muestra su vista normal sobre esa población (badge
                  «Día»). Guías sin promesa evaluable no tienen fecha → no
                  aparecen. */}
              <div className="IG-graficoContainer">
                {dataOTPromesa.length > 0 ? (
                  <>
                    <div className="IG-graficoHeader">
                      <div className="IG-graficoTituloWrap">
                        <h2 className="IG-graficoTitulo">
                          🎯 On Time por período · Fecha promesa
                          <span className="IG-graficoBadge">{diaOT ? 'Día' : vistaOT === 'diaria' ? 'Diario' : 'Mensual'}</span>
                          <span className="IG-graficoBadge DC-badgeRango">{rangoFiltros}</span>
                        </h2>
                      </div>
                      <div className="IG-graficoAcciones">
                        {/* (2026-12-19) Toggle de VISTA COMPARTIDA con el de
                            despacho (alternarVistaOT): cambiarlo aquí cambia
                            también el otro gráfico. */}
                        <div className="IG-toggleGrupo" role="group" aria-label="Vista On Time por fecha de promesa">
                          <button className={`IG-toggleBtn ${vistaOT === 'mensual' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => alternarVistaOT('mensual')}>Mensual</button>
                          <button className={`IG-toggleBtn ${vistaOT === 'diaria' ? 'IG-toggleBtnActivo' : ''}`} onClick={() => alternarVistaOT('diaria')}>Diario</button>
                        </div>
                      </div>
                    </div>
                    {/* (2026-12-18) Misma leyenda que el de despacho: mutan el
                        mismo segSelOT → filtrar en uno filtra el otro. */}
                    {renderLeyendaOT(
                      'promesa',
                      segSelOT.size > 0
                        ? 'El filtro de estados aplica a ambos gráficos y ciudad/destinatario'
                        : diaOT && diaCampoOT === 'promesa' && bucketDiaOT
                        ? 'Toca una barra para ver sus guías'
                        : diaOT
                        ? 'Día fijado en el gráfico de despacho: estas son sus guías por promesa'
                        : vistaOT === 'mensual'
                          ? 'Toca una barra para ver sus días'
                          : 'Cada guía se ubica en la fecha contra la que se juzgó (cita o promesa) — toca un día para su detalle'
                    )}
                    <div className="DC-scrollOT">
                      <div
                        key={`${vistaOT}-${diaOT ?? ''}-${[...segSelOT].sort().join(',')}|${filtrosAplicados.anios.join(',')}|${filtrosAplicados.meses.join(',')}|${grupoAplicado ?? ''}`}
                        className="DC-swapOT"
                        style={{ width: '100%', height: 320, minWidth: diaOT && diaCampoOT === 'promesa' ? undefined : anchoMinOT(dataOTPromesaVis.length) }}
                      >
                      {diaOT && diaCampoOT === 'promesa' && bucketDiaOT ? (
                        /* Zoom de día (promesa): barras HORIZONTALES, una por
                           segmento >0 de las guías juzgadas ese día. Clic →
                           modal con las guías de ese día+segmento. */
                        <ResponsiveContainer width="100%" height={320}>
                          <BarChart
                            data={segmentosDiaOT}
                            layout="vertical"
                            margin={{ top: 16, right: 48, left: 16, bottom: 8 }}
                            style={{ cursor: 'pointer' }}
                          >
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis
                              type="number"
                              allowDecimals={false}
                              tickFormatter={(v: number) => formatearEntero(v)}
                              tick={{ fontSize: 11 }}
                            />
                            <YAxis
                              type="category"
                              dataKey="etiqueta"
                              width={130}
                              tick={tickSegmentoDiaPromesa}
                              interval={0}
                            />
                            {!esMovil && (
                            <Tooltip
                              content={(props: any) => {
                                if (!props.active || !props.payload?.length) return null;
                                const s = props.payload[0].payload as { etiqueta: string; cantidad: number };
                                const pctDia = bucketDiaOT.total > 0 ? Math.round((s.cantidad / bucketDiaOT.total) * 100) : null;
                                const pct = pctOT(bucketDiaOT);
                                return (
                                  <div className="IG-tooltipSerie">
                                    <p className="IG-tooltipSerieFecha">
                                      {format(parseISO(diaOT), "d 'de' MMMM yyyy", { locale: es })} <span style={{ color: '#8aa0b8' }}>(promesa)</span>
                                    </p>
                                    <p><b>{s.etiqueta}</b>: {formatearEntero(s.cantidad)}{pctDia != null ? ` (${pctDia}% del día)` : ''}</p>
                                    <p className="IG-tooltipSerieSub">
                                      Guías juzgadas el día: {formatearEntero(bucketDiaOT.total)} · % OT: {pct ?? '—'}
                                    </p>
                                  </div>
                                );
                              }}
                              cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }}
                            />
                            )}
                            <Bar
                              dataKey="cantidad"
                              name="Guías"
                              radius={[0, 4, 4, 0]}
                              onClick={(data: any) => abrirDetalleSegmento(String(data?.payload?.etiqueta ?? ''), undefined, 'promesa')}
                              isAnimationActive={ANIM_BARRAS.isAnimationActive}
                              animationDuration={ANIM_BARRAS.animationDuration}
                              animationEasing={ANIM_BARRAS.animationEasing}
                            >
                              {segmentosDiaOT.map(s => (
                                <Cell key={s.etiqueta} fill={s.color} />
                              ))}
                              <LabelList
                                dataKey="cantidad"
                                position="right"
                                offset={8}
                                formatter={(v: number) => (v > 0 ? `${v}` : '')}
                                style={{ fill: '#0f1928', fontSize: 11, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <ResponsiveContainer width="100%" height={320}>
                          <BarChart
                            data={dataOTPromesaVis}
                            margin={{ top: vistaOT === 'diaria' ? 34 : 24, right: 20, left: 20, bottom: 10 }}
                            onClick={clicBarraOTPromesa}
                            style={{ cursor: 'pointer' }}
                          >
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="periodo"
                            tickFormatter={(v: string) => {
                              try {
                                return vistaOT === 'diaria'
                                  ? format(parseISO(v), 'd MMM', { locale: es })
                                  : format(parseISO(v + '-01'), 'MMM yy', { locale: es });
                              } catch { return v; }
                            }}
                            tick={{ fontSize: 11 }}
                            angle={vistaOT === 'diaria' ? -90 : 0}
                            textAnchor={vistaOT === 'diaria' ? 'end' : 'middle'}
                            height={vistaOT === 'diaria' ? 60 : 30}
                          />
                          <YAxis tickFormatter={(v: number) => formatearEntero(v)} width={60} allowDecimals={false} />
                          {!esMovil && <Tooltip content={tooltipOTPromesa} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />}
                          {segActivosOT.map((s, i) => (
                            <Bar
                              key={s.clave}
                              dataKey={s.clave as string}
                              name={s.etiqueta}
                              stackId="otPromesa"
                              fill={s.color}
                              onClick={(d: any) => clicSegmentoOTPromesa(s.etiqueta, d)}
                              isAnimationActive={ANIM_BARRAS.isAnimationActive}
                              animationDuration={ANIM_BARRAS.animationDuration}
                              animationEasing={ANIM_BARRAS.animationEasing}
                            >
                              {i === segActivosOT.length - 1 && (
                                vistaOT === 'diaria' ? (
                                  <LabelList dataKey="totalSel" content={etiquetaTotalDiarioOT} />
                                ) : (
                                  <LabelList
                                    dataKey="totalSel"
                                    position="top"
                                    offset={10}
                                    formatter={(v: number) => (v > 0 ? `${v}` : '')}
                                    style={{ fill: '#0f1928', fontSize: 10, fontWeight: 700 }}
                                  />
                                )
                              )}
                            </Bar>
                          ))}
                        </BarChart>
                        </ResponsiveContainer>
                      )}
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="IG-sinDatos">
                    <p>No hay guías con fecha de promesa evaluable en el período seleccionado</p>
                  </div>
                )}
              </div>
              </div>
            ))}

            {/* (2026-10-30) OT desagregado por campo del TMS — barras
                horizontales del período filtrado: ciudad_destino y
                destinatario (top 12 por guías evaluables; % como longitud,
                color por umbral). Solo en el portal de clientes. */}
            {/* Lado a lado en pantallas grandes (grid 2 columnas ≥1200px,
                apilados abajo de ese ancho). */}
            {modoExterno && pestanaPortal === 'gerenciales' && (cargandoGuias ? (
              <div className="DC-portalGrid">
                <SkeletonGrafico bajo />
                <SkeletonGrafico bajo />
              </div>
            ) : (
              <div className="DC-portalGrid">
                {graficoOTCampo('🗺 On Time por ciudad de destino', filtrarOTCampo(otAcido ? otPorCiudadAcida : otPorCiudad), 'ciudad')}
                {graficoOTCampo('🏥 On Time por destinatario', filtrarOTCampo(otAcido ? otPorDestinatarioAcida : otPorDestinatario), 'dest')}
              </div>
            ))}

            {/* (2026-12-18) Modal «entregas del destinatario» — clic en una
                barra de «On Time por destinatario» abre DIRECTO la TABLA de
                entregas (pedido del área: sin paso intermedio); el desglose
                «Por cliente» queda como vista opcional del mismo modal.
                Mismo overlay/estructura del modal del detalle del día. */}
            {destModal && (
              <div className="DC-modalFondo" onClick={cerrarDestModal}>
                <div
                  className="DC-modalCard DC-detalleDia"
                  role="dialog"
                  aria-modal="true"
                  aria-label={`Entregas del destinatario: ${destModal}`}
                  onClick={e => e.stopPropagation()}
                >
                  <div className="DC-detalleDiaHeader">
                    <h3 className="DC-detalleDiaTitulo">
                      <span className="IG-tooltipEtapa" style={{ background: '#2a78d6' }} />
                      📋 Entregas de {destModal}{destModalCliente ? ` · ${destModalCliente}` : ''}
                      <span className="DC-detalleDiaN">
                        {cargandoDestModal
                          ? 'cargando…'
                          : destModalVista === 'tabla'
                            ? `${formatearEntero(filasTablaDestModal.length)} guías`
                            : `${clientesDestModal.length} cliente${clientesDestModal.length === 1 ? '' : 's'}`}
                      </span>
                      <span className="IG-graficoBadge DC-badgeRango">{rangoFiltros}</span>
                    </h3>
                    <div className="DC-detalleDiaAcciones">
                      <div className="DC-segmentoOT" role="group" aria-label="Vista del destinatario">
                        <button
                          type="button"
                          className={`DC-segmentoOTBtn ${destModalVista === 'tabla' ? 'DC-segmentoOTBtnActivo' : ''}`}
                          onClick={() => setDestModalVista('tabla')}
                          title="Ver la tabla de entregas del destinatario"
                        >Entregas</button>
                        <button
                          type="button"
                          className={`DC-segmentoOTBtn ${destModalVista === 'clientes' ? 'DC-segmentoOTBtnActivo' : ''}`}
                          onClick={() => setDestModalVista('clientes')}
                          title="Ver el desglose del OT por cliente (Kabi / FK Servicio Técnico)"
                        >Por cliente</button>
                      </div>
                      {destModalCliente && destModalVista === 'tabla' && (
                        <button
                          className="DC-botonExcelOT"
                          onClick={() => setDestModalCliente(null)}
                          title="Volver a ver las entregas de todos los clientes"
                        >
                          ← Todos
                        </button>
                      )}
                      <button
                        className="DC-botonExcelOT"
                        onClick={exportarDestModal}
                        disabled={destModalVista === 'tabla' ? !filasTablaDestModal.length : !clientesDestModal.length}
                        title="Descargar en Excel lo visible (las entregas o el resumen por cliente)"
                      >
                        <span className="DC-iconoExcel" aria-hidden="true">X</span> Excel
                      </button>
                      <button className="DC-detalleDiaCerrar" onClick={cerrarDestModal} title="Cerrar">✕</button>
                    </div>
                  </div>
                  {cargandoDestModal ? (
                    <CamionCargando texto="Cargando las entregas del destinatario…" />
                  ) : destModalVista === 'tabla' ? (
                    filasTablaDestModal.length === 0 ? (
                      <div className="IG-sinDatos"><p>No hay guías de este destinatario en el filtro</p></div>
                    ) : (
                      <div className="DC-detalleDiaTabla">
                        <table className="IG-tabla">
                          <thead>
                            <tr>
                              <th>Guía</th>
                              <th>Destino</th>
                              <th>F. Emisión</th>
                              <th>Estado</th>
                              <th>F. Entrega</th>
                              <th title="Hora de llegada del vehículo (columna « Hora  Llegada » del informe TMS)">H. llegada</th>
                              <th title="Fecha límite: la de CITA si es válida; si no, emisión + promesa del destino (días hábiles)">F. Promesa</th>
                              <th title="Franja horaria de la cita manual con la que SE JUZGÓ (gabela de 3h ya aplicada si inicio = fin)">Franja cita</th>
                              {/* (2026-12-21) «Días háb.» fuera a pedido del área. */}
                              <th title="Días ORIGINALES del destino con que se armó la fecha de promesa">Lead time</th>
                              <th title="1 = entregada dentro de la fecha promesa; 0 = tarde; 🕒 = en curso; — = no evaluable">OT</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filasTablaDestModal.map(f => (
                              <tr key={f.guia}>
                                <td className="DC-guiaCeldaNum">{celdaGuiaTraza(f.guia)}</td>
                                <td className="DC-guiaCeldaDest">{f.ciudad_destino || '—'}</td>
                                <td>{formatearFecha(f.fecha_emision).replaceAll('-', '/')}</td>
                                <td>
                                  {f.novedad ? (
                                    <span
                                      className="DC-guiaChip DC-guiaChipJustificada"
                                      title={`Novedad reportada — causal: ${f.novedad.causal}. ${f.novedad.justificacion}`}
                                    >
                                      💬 {f.novedad.causal}
                                    </span>
                                  ) : f.estado ? (
                                    <span className={`DC-guiaChip ${claseChipEstado(f.estado)}`}>{f.estado}</span>
                                  ) : (
                                    <span title={`Estado original del TMS: ${f.estado_crudo || '(vacío)'}`}>—</span>
                                  )}
                                </td>
                                <td>{formatearFecha(f.fecha_entrega).replaceAll('-', '/')}</td>
                                <td className="DC-guiaCeldaNum">{f.hora_llegada ?? '—'}</td>
                                <td>
                                  {f.fecha_promesa
                                    ? <span title={f.origen_promesa === 'CITA' ? 'Promesa: fecha de cita' : 'Promesa: emisión + días del destino (hábiles)'}>
                                        {formatearFecha(f.fecha_promesa).replaceAll('-', '/')}
                                        {f.origen_promesa === 'CITA' && <span className="DC-guiaOrigPromesa DC-guiaOrigPromesaCita"> cita</span>}
                                      </span>
                                    : '—'}
                                </td>
                                <td className="DC-guiaCeldaNum">{f.franja_cita ?? '—'}</td>
                                <td className="DC-guiaCeldaNum">{f.dias_promesa ?? '—'}</td>
                                <td>{chipOTFila(f)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )
                  ) : clientesDestModal.length === 0 ? (
                    <div className="IG-sinDatos"><p>No hay guías del destinatario en el filtro</p></div>
                  ) : (
                    <div className="DC-destModalGrafico">
                      <p className="IG-graficoSub">Clic en un cliente para ver sus entregas — % OT del filtro vigente</p>
                      {/* (2026-12-18) El clic en el cliente pasa DIRECTO a la
                          tabla filtrada por ese cliente. */}
                      <div style={{ width: '100%', height: Math.max(180, clientesDestModal.length * 56 + 40) }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={clientesDestModal} layout="vertical" margin={{ top: 8, right: 56, left: 8, bottom: 8 }}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis type="number" domain={[0, 100]} tickFormatter={(v: number) => `${v}%`} tick={{ fontSize: 11 }} allowDecimals={false} />
                            <YAxis
                              type="category"
                              dataKey="cliente"
                              width={150}
                              tick={{ fontSize: 11 }}
                              tickFormatter={(v: string) => (v.length > 22 ? `${v.slice(0, 21)}…` : v)}
                            />
                            <Tooltip
                              content={(props: any) => {
                                if (!props.active || !props.payload?.length) return null;
                                const d = props.payload[0].payload as ClienteDest;
                                return (
                                  <div className="IG-tooltipSerie">
                                    <p className="IG-tooltipSerieFecha">{d.cliente}</p>
                                    <p>Cumplieron: <b>{formatearEntero(d.cumplieron)}</b></p>
                                    <p>Cumplido con novedad: <b>{formatearEntero(d.conNovedad)}</b></p>
                                    {d.devolucionTotal > 0 && <p>Devolución total: <b>{formatearEntero(d.devolucionTotal)}</b></p>}
                                    <p>No cumplieron: <b>{formatearEntero(d.noCumplieron)}</b></p>
                                    {d.noCumplieronCita > 0 && <p>No cumplieron cita: <b>{formatearEntero(d.noCumplieronCita)}</b></p>}
                                    <p className="IG-tooltipSerieSub">
                                      {d.pct}% OT · {formatearEntero(d.evaluables)} evaluables · {formatearEntero(d.total)} guías
                                    </p>
                                  </div>
                                );
                              }}
                              cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }}
                            />
                            <Bar
                              dataKey="pct"
                              name="% OT"
                              radius={[0, 4, 4, 0]}
                              cursor="pointer"
                              className="DC-otCampoBarraClic"
                              onClick={(d: any) => {
                                const cliente = d?.payload?.cliente;
                                if (cliente) {
                                  setDestModalCliente(String(cliente));
                                  setDestModalVista('tabla');
                                }
                              }}
                            >
                              {clientesDestModal.map(g => (
                                <Cell key={g.cliente} fill={colorOT(g.pct)} />
                              ))}
                              <LabelList
                                dataKey="pct"
                                position="right"
                                offset={12}
                                formatter={(v: number) => `${v}%`}
                                style={{ fill: '#0f1928', fontSize: 11, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 🚛 Uso de vehículos solicitados — drill-down: promedio % de uso
                por tipo solicitado → evolución por período → destino → tabla
                casi a nivel de consecutivo. % de uso = kg reales / tope de la
                categoría del tipo solicitado (TRACTOMULA: 34.000 kg de
                referencia). Todo se agrupa en el frontend con las filas de
                /uso-vehiculos (una por consecutivo_vehiculo).
                Oculto en modoExterno (portal de clientes). */}
            {!modoExterno && (
            cargandoUso ? (
              <SkeletonGrafico bajo />
            ) : errorUso ? (
              <div className="IG-graficoContainer">
                <div className="IG-sinDatos">
                  <p>{errorUso}</p>
                  <button className="DC-reintentar" onClick={() => obtenerUsoVehiculos()}>Reintentar</button>
                </div>
              </div>
            ) : (
              <div className="IG-graficoContainer">
                {/* Trazabilidad del uso: buscar por pedido Vulcano trae el(los)
                    vehículo(s) que lo llevaron, en todo el histórico. */}
                <div className="DC-trazaBarra">
                  <input
                    className="DC-trazaInput"
                    type="text"
                    placeholder="Trazabilidad: número de pedido Vulcano (trae el vehículo que lo llevó)…"
                    value={inputUsoTraza}
                    onChange={e => setInputUsoTraza(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && aplicarTrazaUso()}
                    disabled={cargandoUso}
                  />
                  <button className="DC-trazaBtn" onClick={aplicarTrazaUso} disabled={cargandoUso}>Buscar</button>
                  {trazaUsoActiva && (
                    <button className="DC-trazaBtn DC-trazaBtnLimpiar" onClick={limpiarTrazaUso} title="Quitar la búsqueda y volver al drill-down">
                      ✕ Limpiar
                    </button>
                  )}
                </div>
                {trazaUsoActiva && (
                  <p className="DC-trazaInfo">
                    🔎 Pedido Vulcano <strong>{trazaUsoActiva}</strong> — buscando en todo el histórico (los filtros de Año/Mes no aplican ahora). El pedido encontrado queda resaltado.
                  </p>
                )}

                {filasUso.length > 0 ? (
                  <>
                    <div className="IG-graficoHeader">
                      <div className="IG-graficoTituloWrap">
                        <h2 className="IG-graficoTitulo">
                          🚛 Uso de vehículos solicitados
                          <span className="IG-graficoBadge">
                            {trazaUsoActiva ? 'Búsqueda' : drillUso.destino ? 'Detalle por vehículo' : drillUso.periodo ? 'Por destino' : drillUso.tipo ? 'Por período' : 'Por tipo'}
                          </span>
                          {!trazaUsoActiva && <span className="IG-graficoBadge DC-badgeRango">{rangoFiltros}</span>}
                        </h2>
                      </div>
                      {drillUso.tipo && !drillUso.periodo && !trazaUsoActiva && (
                        <div className="IG-graficoAcciones">
                          <div className="IG-toggleGrupo" role="group" aria-label="Vista uso de vehículos">
                            <button
                              className={`IG-toggleBtn ${vistaUso === 'mensual' ? 'IG-toggleBtnActivo' : ''}`}
                              onClick={() => { setVistaUso('mensual'); setDrillUso(d => ({ ...d, periodo: null, destino: null })); }}
                            >Mensual</button>
                            <button
                              className={`IG-toggleBtn ${vistaUso === 'diaria' ? 'IG-toggleBtnActivo' : ''}`}
                              onClick={() => { setVistaUso('diaria'); setDrillUso(d => ({ ...d, periodo: null, destino: null })); }}
                            >Diario</button>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* El drill-down completo se oculta mientras hay una
                        búsqueda activa: la trazabilidad ES el nivel de detalle. */}
                    {!trazaUsoActiva && (<>

                    {/* Breadcrumb del drill-down: cada segmento vuelve a su nivel */}
                    <div className="DC-usoCrumb" aria-label="Nivel de detalle">
                      <button
                        className={`DC-usoCrumbBtn ${!drillUso.tipo ? 'DC-usoCrumbActual' : ''}`}
                        onClick={() => setDrillUso({ tipo: null, periodo: null, destino: null })}
                      >Todos los tipos</button>
                      {drillUso.tipo && (
                        <>
                          <span className="DC-usoCrumbSep">›</span>
                          <button
                            className={`DC-usoCrumbBtn ${drillUso.tipo && !drillUso.periodo ? 'DC-usoCrumbActual' : ''}`}
                            onClick={() => setDrillUso({ tipo: drillUso.tipo, periodo: null, destino: null })}
                          >{drillUso.tipo}</button>
                        </>
                      )}
                      {drillUso.periodo && (
                        <>
                          <span className="DC-usoCrumbSep">›</span>
                          <button
                            className={`DC-usoCrumbBtn ${drillUso.periodo && !drillUso.destino ? 'DC-usoCrumbActual' : ''}`}
                            onClick={() => setDrillUso({ tipo: drillUso.tipo, periodo: drillUso.periodo, destino: null })}
                          >
                            {(() => {
                              try {
                                return format(parseISO(drillUso.periodo!.length === 7 ? drillUso.periodo! + '-01' : drillUso.periodo!), vistaUso === 'diaria' ? 'd MMM yy' : 'MMM yy', { locale: es });
                              } catch { return drillUso.periodo; }
                            })()}
                          </button>
                        </>
                      )}
                      {drillUso.destino && (
                        <>
                          <span className="DC-usoCrumbSep">›</span>
                          <span className="DC-usoCrumbBtn DC-usoCrumbActual">{drillUso.destino}</span>
                        </>
                      )}
                    </div>

                    <p className="IG-graficoSub">
                      <span style={{ color: '#16A34A' }}>●</span> ≥ 80% (bien utilizado) &nbsp;&nbsp;
                      <span style={{ color: '#DC2626' }}>●</span> &lt; 80% (subutilizado) &nbsp;&nbsp;
                      <span style={{ color: '#64748b' }}>–</span> % uso = kg reales ÷ tope del tipo solicitado
                    </p>

                    {/* Nivel 1: promedio de uso por tipo solicitado */}
                    {!drillUso.tipo && (
                      <div style={{ width: '100%', height: 320 }}>
                        <ResponsiveContainer width="100%" height={320}>
                          <BarChart data={usoPorTipo} margin={{ top: 24, right: 20, left: 10, bottom: 4 }}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis dataKey="clave" tick={{ fontSize: 11 }} interval={0} />
                            <YAxis unit="%" width={56} allowDecimals={false} />
                            <Tooltip content={tooltipUsoTipo} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />
                            <ReferenceLine y={100} stroke="#64748b" strokeDasharray="6 4" label={{ value: 'Tope 100%', position: 'insideTopRight', fill: '#64748b', fontSize: 11, fontWeight: 700 }} />
                            <Bar
                              dataKey="uso"
                              name="% uso promedio"
                              isAnimationActive={false}
                              cursor="pointer"
                              onClick={(_: unknown, i: number) => {
                                const d = usoPorTipo[i];
                                if (d) setDrillUso({ tipo: d.clave, periodo: null, destino: null });
                              }}
                            >
                              {usoPorTipo.map(d => (
                                <Cell key={d.clave} fill={colorUso(d.uso)} />
                              ))}
                              <LabelList
                                dataKey="uso"
                                position="top"
                                offset={10}
                                formatter={(v: number | null) => (v == null ? '' : `${Math.round(v)}%`)}
                                style={{ fill: '#0f1928', fontSize: 10, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    {/* Nivel 2: evolución del % de uso del tipo por período */}
                    {drillUso.tipo && !drillUso.periodo && (
                      <div style={{ width: '100%', height: 320 }}>
                        <ResponsiveContainer width="100%" height={320}>
                          <BarChart data={usoPorPeriodo} margin={{ top: 24, right: 20, left: 10, bottom: 4 }}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis
                              dataKey="clave"
                              tick={{ fontSize: 11 }}
                              interval={0}
                              angle={vistaUso === 'diaria' ? -90 : 0}
                              textAnchor={vistaUso === 'diaria' ? 'end' : 'middle'}
                              height={vistaUso === 'diaria' ? 60 : 30}
                              tickFormatter={(v: string) => {
                                try {
                                  return format(parseISO(v + (v.length === 7 ? '-01' : '')), vistaUso === 'diaria' ? 'd MMM' : 'MMM yy', { locale: es });
                                } catch { return v; }
                              }}
                            />
                            <YAxis unit="%" width={56} allowDecimals={false} />
                            <Tooltip content={tooltipUsoPeriodo} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />
                            <ReferenceLine y={100} stroke="#64748b" strokeDasharray="6 4" label={{ value: 'Tope 100%', position: 'insideTopRight', fill: '#64748b', fontSize: 11, fontWeight: 700 }} />
                            <Bar
                              dataKey="uso"
                              name="% uso promedio"
                              isAnimationActive={false}
                              cursor="pointer"
                              onClick={(_: unknown, i: number) => {
                                const d = usoPorPeriodo[i];
                                if (d) setDrillUso({ tipo: drillUso.tipo, periodo: d.clave, destino: null });
                              }}
                            >
                              {usoPorPeriodo.map(d => (
                                <Cell key={d.clave} fill={colorUso(d.uso)} />
                              ))}
                              <LabelList
                                dataKey="uso"
                                position="top"
                                offset={10}
                                formatter={(v: number | null) => (v == null ? '' : `${Math.round(v)}%`)}
                                style={{ fill: '#0f1928', fontSize: 10, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    {/* Nivel 3: % de uso por destino (barras horizontales) */}
                    {drillUso.periodo && !drillUso.destino && (
                      <div style={{ width: '100%', height: Math.max(160, usoPorDestino.length * 34 + 60) }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={usoPorDestino} layout="vertical" margin={{ top: 10, right: 40, left: 10, bottom: 4 }}>
                            <CartesianGrid strokeDasharray="3 3" />
                            <XAxis type="number" unit="%" allowDecimals={false} />
                            <YAxis type="category" dataKey="clave" width={150} tick={{ fontSize: 11 }} />
                            <Tooltip content={tooltipUsoDestino} cursor={{ fill: 'rgba(15, 25, 40, 0.06)' }} />
                            <ReferenceLine x={100} stroke="#64748b" strokeDasharray="6 4" />
                            <Bar
                              dataKey="uso"
                              name="% uso promedio"
                              isAnimationActive={false}
                              cursor="pointer"
                              onClick={(_: unknown, i: number) => {
                                const d = usoPorDestino[i];
                                if (d) setDrillUso({ tipo: drillUso.tipo, periodo: drillUso.periodo, destino: d.clave });
                              }}
                            >
                              {usoPorDestino.map(d => (
                                <Cell key={d.clave} fill={colorUso(d.uso)} />
                              ))}
                              <LabelList
                                dataKey="uso"
                                position="right"
                                formatter={(v: number | null) => (v == null ? '' : `${Math.round(v)}%`)}
                                style={{ fill: '#0f1928', fontSize: 10, fontWeight: 700 }}
                              />
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}

                    {/* Nivel 4: detalle casi a nivel de consecutivo_vehiculo */}
                    {drillUso.destino && (
                      <div className="DC-guiaCuerpo">
                        <div className="DC-guiaAcciones" style={{ justifyContent: 'flex-end' }}>
                          <button className="DC-guiaBotonExportar" onClick={exportarUsoExcel}>
                            ⬇ Exportar Excel ({formatearEntero(filasDestinoUso.length)})
                          </button>
                        </div>
                        <TablaDetalleUso filas={filasDestinoUso} />
                      </div>
                    )}

                    </>)}

                    {/* Resultado de la trazabilidad: el(los) vehículo(s) que
                        llevan el pedido Vulcano buscado, ya desplegados. */}
                    {trazaUsoActiva && (
                      <div className="DC-guiaCuerpo">
                        <div className="DC-guiaAcciones" style={{ justifyContent: 'flex-end' }}>
                          <button className="DC-guiaBotonExportar" onClick={exportarUsoExcel}>
                            ⬇ Exportar Excel ({formatearEntero(filasUso.length)})
                          </button>
                        </div>
                        <TablaDetalleUso filas={filasUso} />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="IG-sinDatos">
                    <p>{trazaUsoActiva
                      ? `Ningún vehículo de este cliente lleva el pedido Vulcano "${trazaUsoActiva}"`
                      : 'No hay vehículos para el período seleccionado'}</p>
                  </div>
                )}
              </div>
            ))}

            {/* Informe de guías TMS — SOLO dashboard interno (2026-10-30: en el
                portal de clientes se quitó; su fetch sigue siendo el que
                alimenta las series del gráfico OT). Colapsable.
                planilla_siscore (Mongo, media milla) == guia (PostgreSQL
                informe_guias_tms); puede traer varias guías por coma → una
                fila por guía. Fetch perezoso al abrir. */}
            {!modoExterno && (
            <section className="DC-guiaSeccion">
              {/* Trazabilidad: guía, planilla o destinatario (parcial) → el
                  backend busca en TODO el histórico (ignora año/mes) y
                  reemplaza la tabla; el gráfico OT sigue con el período. */}
              <div className="DC-trazaBarra">
                <input
                  className="DC-trazaInput"
                  type="text"
                  placeholder="Trazabilidad: n° de guía, planilla o destinatario…"
                  value={inputTraza}
                  onChange={e => setInputTraza(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && aplicarTraza()}
                  disabled={cargandoGuias}
                />
                <button className="DC-trazaBtn" onClick={aplicarTraza} disabled={cargandoGuias}>Buscar</button>
                {trazaActiva && (
                  <button className="DC-trazaBtn DC-trazaBtnLimpiar" onClick={limpiarTraza} title="Quitar filtro de trazabilidad">
                    ✕ Limpiar
                  </button>
                )}
              </div>
              {trazaActiva && (
                <p className="DC-trazaInfo">
                  🔎 Trazabilidad por <strong>{trazaActiva}</strong> — buscando en todo el histórico (los filtros de Año/Mes no aplican a esta tabla; el gráfico OT sigue con el período).
                </p>
              )}
              <button className="DC-guiaToggle" onClick={alternarInforme} aria-expanded={informeAbierto}>
                <h2 className="DC-guiaTitulo">🚚 Informe de guías TMS</h2>
                {resumenGuias && !cargandoGuias && (
                  <div className="DC-guiaTiles">
                    <div className="DC-guiaTile">
                      <span className="DC-guiaTileValor">{formatearEntero(resumenGuias.total_guias)}</span>
                      <span className="DC-guiaTileLabel">Guías</span>
                    </div>
                    <div className="DC-guiaTile" title="Planillas distintas del TMS en el período (las que tienen n° asignado)">
                      <span className="DC-guiaTileValor">{formatearEntero(resumenGuias.total_planillas)}</span>
                      <span className="DC-guiaTileLabel">Planillas</span>
                    </div>
                    <div className="DC-guiaTile DC-guiaTileExito">
                      <span className="DC-guiaTileValor">{formatearEntero(resumenGuias.entregadas)}</span>
                      <span className="DC-guiaTileLabel">Entregadas</span>
                    </div>
                    <div
                      className="DC-guiaTile DC-guiaTileOT"
                      title={`On Time: ${resumenGuias.ot_cumplen + resumenGuias.ot_justificadas}/${resumenGuias.ot_cumplen + resumenGuias.ot_no_cumplen + resumenGuias.ot_justificadas} guías cumplidas (dentro de la cita/promesa por DÍA, con las de novedad contando como cumplidas)`}
                    >
                      <span className="DC-guiaTileValor">
                        {resumenGuias.ot_pct != null ? `${resumenGuias.ot_pct}%` : '—'}
                      </span>
                      <span className="DC-guiaTileLabel">On Time</span>
                    </div>
                    <div className="DC-guiaTile DC-guiaTileProceso">
                      <span className="DC-guiaTileValor">{formatearEntero(resumenGuias.en_proceso)}</span>
                      <span className="DC-guiaTileLabel">En proceso</span>
                    </div>
                    <div className="DC-guiaTile DC-guiaTileMuta" title="Guías cuyo estado en el TMS no es reconocido (viene vacío o con basura)">
                      <span className="DC-guiaTileValor">{formatearEntero(resumenGuias.sin_info)}</span>
                      <span className="DC-guiaTileLabel">Sin info</span>
                    </div>
                  </div>
                )}
                <FaChevronDown className={`DC-chevron DC-guiaChevron ${informeAbierto ? 'DC-chevronOpen' : ''}`} />
              </button>

              {informeAbierto && (
                <div className="DC-guiaCuerpo">
                  {cargandoGuias ? (
                    <div className="DC-skelTabla">
                      {Array.from({ length: 8 }, (_, i) => (
                        <div key={i} className="DC-skelFila">
                          <div className="DC-skel DC-skelCelda" />
                          <div className="DC-skel DC-skelCelda" />
                          <div className="DC-skel DC-skelCelda" />
                          <div className="DC-skel DC-skelCelda" />
                        </div>
                      ))}
                    </div>
                  ) : errorGuias ? (
                    <div className="IG-sinDatos">
                      <p>{errorGuias}</p>
                      <button className="DC-reintentar" onClick={obtenerInformeGuias}>Reintentar</button>
                    </div>
                  ) : filasGuias.length === 0 ? (
                    <div className="IG-sinDatos"><p>No hay guías para el período seleccionado</p></div>
                  ) : (
                    <>
                      {advertenciaGuias && <p className="DC-guiaAdvertencia">⚠ {advertenciaGuias}</p>}
                      <div className="DC-guiaTablaWrapper">
                        <table className="IG-tabla">
                          <thead>
                            <tr>
                              <th>Guía</th>
                              <th title="N° de planilla del TMS (agrupa las guías del mismo viaje)">Planilla</th>
                              <th>Destino</th>
                              <th>Destinatario</th>
                              <th>F. Emisión</th>
                              <th>Piezas</th>
                              <th>Kilos</th>
                              <th>Estado</th>
                              <th>F. Entrega</th>
                              <th title="Fecha límite: la de CITA si es válida; si no, emisión + promesa del destino (días hábiles)">F. Promesa</th>
                              <th title="Días hábiles transcurridos (sin sáb/dom/festivos)">Días háb.</th>
                              <th title="1 = entregada dentro de la fecha promesa; 0 = tarde; 🕒 = en curso (pendiente, no cuenta en el % OT); — = no evaluable">OT</th>
                              <th>F. Digitalización</th>
                              <th>F. Cita</th>
                            </tr>
                          </thead>
                          <tbody>
                            {filasGuias.map(f => (
                              <tr key={f.guia}>
                                <td className="DC-guiaCeldaNum">{f.guia}</td>
                                <td className="DC-guiaCeldaNum">{f.planilla ?? '—'}</td>
                                <td className="DC-guiaCeldaDest">{f.ciudad_destino || '—'}</td>
                                <td className="DC-guiaCeldaDest">{f.destinatario ?? '—'}</td>
                                <td>{formatearFecha(f.fecha_emision)}</td>
                                <td className="DC-guiaCeldaNum">{f.piezas != null ? formatearEntero(f.piezas) : '—'}</td>
                                <td className="DC-guiaCeldaNum">{f.kilos != null ? formatearEntero(f.kilos) : '—'}</td>
                                <td>
                                  {f.novedad ? (
                                    <span
                                      className="DC-guiaChip DC-guiaChipJustificada"
                                      title={`Novedad reportada — causal: ${f.novedad.causal}. ${f.novedad.justificacion}${f.novedad.nombre || f.novedad.usuario ? ` (registró: ${f.novedad.nombre || f.novedad.usuario})` : ''}`}
                                    >
                                      💬 {f.novedad.causal}
                                    </span>
                                  ) : f.estado ? (
                                    <span className={`DC-guiaChip ${claseChipEstado(f.estado)}`}>{f.estado}</span>
                                  ) : (
                                    <span title={`Estado original del TMS: ${f.estado_crudo || '(vacío)'}`}>—</span>
                                  )}
                                </td>
                                <td>{formatearFecha(f.fecha_entrega)}</td>
                                <td>
                                  {f.fecha_promesa
                                    ? <span title={f.origen_promesa === 'CITA' ? 'Promesa: fecha de cita' : 'Promesa: emisión + días del destino (hábiles)'}>
                                        {formatearFecha(f.fecha_promesa)}
                                        {f.origen_promesa === 'CITA' && <span className="DC-guiaOrigPromesa DC-guiaOrigPromesaCita"> cita</span>}
                                      </span>
                                    : '—'}
                                </td>
                                <td className="DC-guiaCeldaNum">{f.dias_habiles ?? '—'}</td>
                                <td>{chipOTFila(f)}</td>
                                <td>{formatearFecha(f.fecha_digitalizacion)}</td>
                                <td>{formatearFecha(f.fecha_cita_usada || f.fecha_cita)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {paginacionGuias && paginacionGuias.total > 0 && (
                        <div className="DC-guiaPaginacion">
                          <span className="DC-guiaPagInfo">
                            Mostrando {formatearEntero(filasGuias.length)} de {formatearEntero(paginacionGuias.total)} guías
                          </span>
                          {paginacionGuias.hay_mas && (
                            <button className="DC-guiaBotonExportar" onClick={cargarMasGuias} disabled={cargandoMasGuias}>
                              {cargandoMasGuias ? 'Cargando…' : `＋ Cargar más (${paginacionGuias.limite})`}
                            </button>
                          )}
                        </div>
                      )}
                      <div className="DC-guiaAcciones">
                        <button className="DC-guiaBotonExportar" onClick={exportarGuiasExcel}>⬇ Exportar Excel</button>
                        {puedeCargarCitas && (
                          <label className="DC-guiaBotonCargar" title="Carga fechas de cita (GUIA + FECHA_CITA) que reemplazan las del TMS para el cálculo On Time">
                            <FaUpload /> {cargandoCitas ? 'Cargando…' : '⬆ Cargar Citas'}
                            <input
                              type="file"
                              accept=".xlsx,.xls"
                              onChange={handleCargarCitas}
                              disabled={cargandoCitas}
                              style={{ display: 'none' }}
                            />
                          </label>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </section>
            )}
          </>
        )}
      </main>

      {/* Footer */}
      <footer className="DC-footer">
        <p>© {new Date().getFullYear()} Integra — Indicadores por cliente</p>
      </footer>
    </div>
  );
};

export default DashboardCliente;
