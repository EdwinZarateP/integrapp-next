import { crearApiAuth } from './http';

// (2026-12-11) Instancia con Bearer automático + expulsión a login en 401:
// el backend exige JWT en TODO el router /otros-costos (el `usuario=` que
// siguen enviando las funciones de acá es ignorado por el backend).
const api = crearApiAuth();

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL as string;
const BASE_URL = `${API_BASE}/otros-costos`;

// ── Interfaces ───────────────────────────────────────────────────────────────
export interface CostoConcepto {
  tipo_costo: string;
  descripcion: string;
  valor: number;
  proveedor?: string;  // por concepto; obligatorio en CARGUE/DESCARGUE
  oc_proveedor?: string;  // orden de compra del proveedor; opcional, sólo si hay proveedor
  aforador?: string;  // (2026-11-04) nombre del aforador; opcional, sólo para AFORO (sin proveedor)
  telefono_aforador?: string;  // (2026-11-04) teléfono del aforador; opcional, sólo dígitos
}

export interface DatosServicio {
  cliente: string;
  centro_distribucion: string;
  fecha_servicio: string | null;
  piezas: number;
  peso_real: number;
  tipo_vehiculo: string;
  placa: string;
  municipio_destino: string;
  departamento_destino: string;
  transportador: string;
  manifiesto: string;
}

export interface DatosBancarios {
  banco: string;
  codigo_banco?: string;
  tipo_cuenta: string;
  numero_cuenta: string;
  tipo_id_titular?: string;
  cedula_titular: string;
  nombre_titular: string;
}

export interface Conductor {
  nombre: string;
  telefono: string;
}

export interface Movimiento {
  accion: string;
  estado_anterior: string | null;
  estado_nuevo: string | null;
  usuario: string;
  nombre_usuario: string;
  rol: string;
  fecha: string;
  observacion: string;
  ip: string;
}

export interface Adjunto {
  nombre: string;
  url: string;
  content_type: string;
  tamano: number;
  subido_por: string;
  fecha: string;
}

export interface OtroCosto {
  _id?: string;
  consecutivo?: string;
  pedido_vulcano_original: string;
  pedidos_normalizados: string[];
  pedido_encontrado: boolean;
  motivo_no_encontrado: string;
  datos_servicio: DatosServicio;
  costos: CostoConcepto[];
  valor_total: number;
  requiere_aprobacion_control: boolean;
  datos_bancarios: DatosBancarios;
  conductor: Conductor;
  adjuntos?: Adjunto[];
  observaciones: string;
  manifiesto: string;
  valor_despues_retenciones?: number | null;
  estado: string;
  usuario_registro: string;
  perfil_registro: string;
  creado_por: { usuario: string; nombre: string; rol: string; fecha: string };
  aprobacion: { usuario: string; nombre: string; rol: string; fecha: string; observacion: string };
  pago: {
    usuario: string; nombre: string; rol: string; estado_pago: string;
    fecha_pago: string; fecha_pago_ingresada: string | null;
    referencia: string; observaciones: string;
    valor_despues_retenciones?: number | null;
  };
  tramite_vulcano?: 'ok' | 'pendiente';
  tramite_vulcano_info?: {
    usuario: string; nombre: string; rol: string; fecha: string; observacion: string;
  };
  // Devolución dirigida: etapa a la que se devolvió + punto de retorno (para
  // que quien corrige pueda volver directo a quien la devolvió).
  devolucion_info?: {
    etapa: 'operativo' | 'tramite';
    estado_retorno?: string;
    tramite_retorno?: 'ok' | 'pendiente' | null;
    devuelto_por: { usuario: string; nombre: string; rol: string };
    fecha: string;
    motivo: string;
  };
  Referencia_bancaria?: string;
  devuelta_del_historico?: {
    usuario: string; nombre: string; rol: string; fecha: string; motivo: string;
  };
  historial_movimientos: Movimiento[];
  created_at?: string;
  updated_at?: string;
}

export interface PedidoEncontrado {
  _id_origen: string;
  pedido_vulcano: string;
  cliente: string;
  centro_distribucion: string;
  fecha_servicio: string | null;
  piezas: number;
  peso_real: number;
  tipo_vehiculo: string;
  placa: string;
  municipio_destino: string;
  departamento_destino: string;
  transportador: string;
  manifiesto: string;
  total_solicitado: number;
  regional: string;
  estado_pedido: string;
}

export interface ResultadoBusquedaPedidos {
  pedido_vulcano_original: string;
  pedidos_normalizados: string[];
  pedidos_encontrados: PedidoEncontrado[];
  pedidos_no_encontrados: string[];
  pedido_encontrado: boolean;
  totales: { piezas: number; peso_real: number; total_solicitado: number };
  diferencias: Record<string, string[]>;
  advertencia_servicios_diferentes: boolean;
}

export interface ListadoOtrosCostos {
  total: number;
  skip: number;
  limit: number;
  items: OtroCosto[];
}

// ── Enums ────────────────────────────────────────────────────────────────────
export const getTiposCosto = async (): Promise<string[]> => {
  const res = await api.get<string[]>(`${BASE_URL}/tipos-costo`);
  return res.data;
};

export interface BancoCatalogo {
  nombre: string;
  codigo: string;
}

export const getBancos = async (): Promise<BancoCatalogo[]> => {
  const res = await api.get<BancoCatalogo[]>(`${BASE_URL}/bancos`);
  return res.data;
};

export const getTiposCuenta = async (): Promise<string[]> => {
  const res = await api.get<string[]>(`${BASE_URL}/tipos-cuenta`);
  return res.data;
};

export const getClientes = async (): Promise<string[]> => {
  const res = await api.get<string[]>(`${BASE_URL}/clientes`);
  return res.data;
};

// ── Administración del catálogo de clientes (GestionUsuarios, 2026-10-21) ────
export interface ClienteOtroCosto {
  id: string;
  nombre: string;
  nit: string;
  activo: boolean;
}

// Catálogo COMPLETO: incluye los deshabilitados (apartado de GestionUsuarios).
export const getClientesCompletos = async (): Promise<ClienteOtroCosto[]> => {
  const res = await api.get<ClienteOtroCosto[]>(`${BASE_URL}/clientes/completo`);
  return res.data;
};

// Crea un cliente (NIT opcional; nombre único). 409 si ya existe.
export const crearClienteOc = async (nombre: string, nit: string): Promise<ClienteOtroCosto> => {
  const res = await api.post<ClienteOtroCosto>(`${BASE_URL}/clientes/crear`, { nombre, nit });
  return res.data;
};

// Habilita/deshabilita: el deshabilitado sale del dropdown sin borrarse.
export const cambiarEstadoClienteOc = async (id: string, activo: boolean): Promise<void> => {
  await api.put(`${BASE_URL}/clientes/${id}/estado`, { activo });
};

// Proveedores del campo opcional del formulario (catálogo editable en Mongo)
export const getProveedores = async (): Promise<string[]> => {
  const res = await api.get<string[]>(`${BASE_URL}/proveedores`);
  return res.data;
};

// (2026-11-04) Aforadores usados en solicitudes (catálogo auto-alimentado):
// alimenta el autocompletar del campo «Aforador» (concepto AFORO).
export const getAforadores = async (): Promise<string[]> => {
  const res = await api.get<string[]>(`${BASE_URL}/aforadores`);
  return res.data;
};

// Alcance de aprobación por cliente del usuario que consulta (chip informativo)
export const obtenerMiAlcance = async (
  usuario: string,
): Promise<{ perfil: string; todos: boolean; clientes: string[] }> => {
  const res = await api.get<{ perfil: string; todos: boolean; clientes: string[] }>(
    `${BASE_URL}/mi-alcance`,
    { params: { usuario } },
  );
  return res.data;
};

// ── Búsqueda de pedidos ──────────────────────────────────────────────────────
export const buscarPedidos = async (
  usuario: string,
  pedido_vulcano: string,
): Promise<ResultadoBusquedaPedidos> => {
  const res = await api.post<ResultadoBusquedaPedidos>(`${BASE_URL}/buscar-pedidos`, {
    usuario,
    pedido_vulcano,
  });
  return res.data;
};

export const verificarDuplicado = async (payload: {
  usuario: string;
  pedido_vulcano: string;
  manifiesto: string;
  tipo_costo: string;
  valor: number;
}): Promise<{ posible_duplicado: boolean; coincidencias: any[] }> => {
  const res = await api.post(`${BASE_URL}/verificar-duplicado`, payload);
  return res.data;
};

export interface UsoManifiesto {
  manifiesto: string;
  consecutivo: string;
  estado: string;
  origen: string;
  fecha_pago: string | null;
  creado_por: string;
}

export const verificarManifiesto = async (usuario: string, manifiesto: string): Promise<{
  manifiesto: string;
  ya_usado: boolean;
  usos: UsoManifiesto[];
}> => {
  const res = await api.post(`${BASE_URL}/verificar-manifiesto`, { usuario, manifiesto });
  return res.data;
};

// ── Crear / Editar ───────────────────────────────────────────────────────────
// Multipart: el payload JSON va como campo 'payload' y los adjuntos (opcional,
// máx. 10) como campos 'archivos'. Igual que importarPago.
const aFormData = (payload: any, archivos: File[] = []): FormData => {
  const form = new FormData();
  form.append('payload', JSON.stringify(payload));
  archivos.forEach((f) => form.append('archivos', f));
  return form;
};

export const crearSolicitud = async (payload: any, archivos: File[] = []): Promise<any> => {
  const res = await api.post(`${BASE_URL}/crear`, aFormData(payload, archivos), {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export const editarSolicitud = async (payload: any, archivos: File[] = []): Promise<any> => {
  const res = await api.put(`${BASE_URL}/editar`, aFormData(payload, archivos), {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

// ── Flujo de aprobación ──────────────────────────────────────────────────────
// `retornoDirecto` = volver directo a la etapa donde estaba la solicitud cuando
// se devolvió (devolucion_info), sin repetir las etapas ya validadas.
export const enviarAprobacion = async (consecutivo: string, usuario: string, observacion = '', retornoDirecto = false) => {
  const res = await api.post(`${BASE_URL}/enviar-aprobacion`, {
    consecutivo, usuario, observacion, retorno_directo: retornoDirecto,
  });
  return res.data;
};

export const aprobarSolicitud = async (consecutivo: string, usuario: string, observacion = '') => {
  const res = await api.post(`${BASE_URL}/aprobar`, { consecutivo, usuario, observacion });
  return res.data;
};

// `devolverA` = etapa destino de la devolución dirigida: 'operativo' (creador,
// como siempre) o 'tramite' (bandeja del Analista para corregir su registro en
// Vulcano; al marcar OK vuelve directo a Financiero).
export const devolverSolicitud = async (
  consecutivo: string, usuario: string, observacion = '',
  devolverA: 'operativo' | 'tramite' = 'operativo',
) => {
  const res = await api.post(`${BASE_URL}/devolver`, { consecutivo, usuario, observacion, devolver_a: devolverA });
  return res.data;
};

export const rechazarSolicitud = async (consecutivo: string, usuario: string, observacion = '') => {
  const res = await api.post(`${BASE_URL}/rechazar`, { consecutivo, usuario, observacion });
  return res.data;
};

export const marcarTramiteVulcano = async (
  consecutivo: string,
  usuario: string,
  tramite_vulcano: 'ok' | 'pendiente',
  observacion = '',
) => {
  const res = await api.post(`${BASE_URL}/marcar-tramite-vulcano`, { consecutivo, usuario, tramite_vulcano, observacion });
  return res.data;
};

export const registrarPago = async (payload: {
  consecutivo: string;
  usuario: string;
  estado_pago?: string;
  fecha_pago?: string;
  referencia?: string;
  observaciones?: string;
  valor_despues_retenciones?: number;
}) => {
  const res = await api.post(`${BASE_URL}/registrar-pago`, payload);
  return res.data;
};

export const anularSolicitud = async (consecutivo: string, usuario: string, motivo = '') => {
  const res = await api.post(`${BASE_URL}/anular`, { consecutivo, usuario, motivo });
  return res.data;
};

// ── Consultas ────────────────────────────────────────────────────────────────
export interface FiltrosListado {
  usuario: string;
  estado?: string;
  // (2026-12-16) Área del flujo (quién tiene la pelota): operativo | aprobacion
  // | tramite | pago. El backend la compone con estado + tramite_vulcano +
  // devolucion_info.etapa — convive con `estado` por compatibilidad.
  area?: string;
  fecha_inicio?: string;
  fecha_fin?: string;
  pedido?: string;
  placa?: string;
  manifiesto?: string;
  cliente?: string;
  regional?: string;
  skip?: number;
  limit?: number;
}

const aParams = (f: FiltrosListado): Record<string, string | number> => {
  const p: Record<string, string | number> = { usuario: f.usuario };
  (['estado', 'area', 'fecha_inicio', 'fecha_fin', 'pedido', 'placa', 'manifiesto', 'cliente', 'regional'] as const).forEach((k) => {
    if (f[k]) p[k] = f[k] as string;
  });
  if (f.skip !== undefined) p.skip = f.skip;
  if (f.limit !== undefined) p.limit = f.limit;
  return p;
};

export const listarActivos = async (f: FiltrosListado): Promise<ListadoOtrosCostos> => {
  const res = await api.get<ListadoOtrosCostos>(`${BASE_URL}/`, { params: aParams(f) });
  return res.data;
};

export const listarHistorico = async (f: FiltrosListado): Promise<ListadoOtrosCostos> => {
  const res = await api.get<ListadoOtrosCostos>(`${BASE_URL}/historico`, { params: aParams(f) });
  return res.data;
};

export const obtenerDetalleActivo = async (consecutivo: string, usuario: string): Promise<OtroCosto> => {
  const res = await api.get<OtroCosto>(`${BASE_URL}/${consecutivo}`, { params: { usuario } });
  return res.data;
};

export const obtenerDetalleHistorico = async (consecutivo: string, usuario: string): Promise<OtroCosto> => {
  const res = await api.get<OtroCosto>(`${BASE_URL}/historico/${consecutivo}`, { params: { usuario } });
  return res.data;
};

// ── Exportar Excel ───────────────────────────────────────────────────────────
export const exportarExcel = async (payload: any): Promise<Blob> => {
  const res = await api.post(`${BASE_URL}/exportar-excel`, payload, { responseType: 'blob' });
  return res.data;
};

// ── Archivo plano bancario (FINANCIERO/ADMIN) ────────────────────────────────
export const exportarPago = async (usuario: string, consecutivos: string[]): Promise<Blob> => {
  const res = await api.post(`${BASE_URL}/exportar-pago`, { usuario, consecutivos }, { responseType: 'blob' });
  return res.data;
};

// Todos los consecutivos listos para el archivo bancario según los filtros
// (aprobados + trámite Vulcano OK), sin paginar. Botón "Seleccionar todos".
export const listarPagables = async (usuario: string, filtros?: Partial<FiltrosListado>): Promise<{
  total: number;
  consecutivos: string[];
  valor_total: number;
}> => {
  const res = await api.get(`${BASE_URL}/pagables`, { params: aParams({ ...filtros, usuario } as FiltrosListado) });
  return res.data;
};

export interface ResultadoImportarPago {
  mensaje: string;
  procesadas: { consecutivo: string; estado: string; referencia_bancaria?: string; valor_despues_retenciones?: number | null }[];
  errores: { consecutivo: string; detalle: string }[];
}

export const importarPago = async (usuario: string, archivo: File): Promise<ResultadoImportarPago> => {
  const form = new FormData();
  form.append('archivo', archivo);
  const res = await api.post(`${BASE_URL}/importar-pago?usuario=${encodeURIComponent(usuario)}`, form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return res.data;
};

export const devolverDelHistorico = async (consecutivo: string, usuario: string, motivo: string) => {
  const res = await api.post(`${BASE_URL}/devolver-del-historico`, { consecutivo, usuario, motivo });
  return res.data;
};

// ── Indicadores del flujo (2026-12-16) ─────────────────────────────────────
// Espejo del contrato de GET /otros-costos/indicadores: pendientes por área
// (foto de HOY, no depende del rango), tiempos por tramo y rework de las
// pagadas cuyo pago cayó en el rango.
export interface PendienteMasAntigua {
  consecutivo: string;
  cliente: string | null;
  valor_total: number;
  estado: string;
  dias: number;
  dias_habiles: number;
  fecha_evento: string;
}

export interface ResumenArea {
  etiqueta: string;
  total: number;
  prom_dias: number;
  prom_dias_habiles: number;
  valor_pendiente: number;
  mas_antiguas: PendienteMasAntigua[];
}

export interface EtapaTiempo {
  clave: 'creacion_envio' | 'envio_aprobacion' | 'aprobacion_tramite' | 'tramite_pago' | 'total';
  etiqueta: string;  // área responsable del tramo (ej. «Financiero»)
  detalle: string;   // tramo que mide (ej. «Trámite OK → pago registrado»)
  n: number;
  prom_dias: number | null;  // null = sin datos en el rango (docs viejos sin campo)
  mediana_dias: number | null;
  prom_horas: number | null;
}

export interface IndicadoresOtrosCostos {
  generado_en: string;
  hoy_colombia: string;
  filtro: { fecha_inicio: string; fecha_fin: string; cliente: string | null };
  pendientes: Record<'operativo' | 'aprobacion' | 'tramite' | 'pago', ResumenArea>;
  tiempos: {
    n_pagadas: number;
    etapas: EtapaTiempo[];
    serie_mensual: { periodo: string; n: number; prom_dias_total: number }[];
  };
  devoluciones: {
    con_devolucion: number;
    eventos_devolucion: number;
    rechazadas: number;
    prom_dias_total_con_devolucion: number | null;
    prom_dias_total_sin_devolucion: number | null;
    por_rol: { rol: string; eventos: number }[];
  };
}

export const obtenerIndicadoresOtrosCostos = async (filtros: {
  usuario: string;
  fecha_inicio?: string;
  fecha_fin?: string;
  cliente?: string;
}): Promise<IndicadoresOtrosCostos> => {
  const params: Record<string, string> = { usuario: filtros.usuario };
  (['fecha_inicio', 'fecha_fin', 'cliente'] as const).forEach((k) => {
    if (filtros[k]) params[k] = filtros[k] as string;
  });
  const res = await api.get<{ success: boolean; data: IndicadoresOtrosCostos }>(
    `${BASE_URL}/indicadores`,
    { params },
  );
  return res.data.data;
};
