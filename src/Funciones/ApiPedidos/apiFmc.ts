// src/Funciones/ApiPedidos/apiFmc.ts
//
// (2026-12-14) Capa API del módulo «FMC Pacientes» — tabla de pacientes de
// Fresenius Medical Care + programación de próximas fechas de entrega
// (PostgreSQL, schema `fmc`). Todas las llamadas van con Bearer JWT
// (crearApiAuth: 401 → expulsa al login).

import { crearApiAuth } from './http';

const api = crearApiAuth();
const BASE = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';
const RAIZ = `${BASE}/fmc/pacientes`;

export type PacienteFmc = {
  id?: number;
  cedula: string;
  sede: string;
  nombre: string;
  direccion: string;
  divipola: string;
  departamento: string;
  municipio: string;
  poblacion: string;
  ruta: string;
  cedi: string;
  celular: string;
  activo?: boolean;
  creado_por?: string;
  creado_en?: string;
  actualizado_por?: string;
  actualizado_en?: string;
  /** Próximas fechas de entrega (ISO), ≤ 3 meses — la vista del cliente. */
  proximas?: string[];
};

export type PacienteFmcData = Omit<PacienteFmc, 'id' | 'activo' | 'creado_por' | 'creado_en' | 'actualizado_por' | 'actualizado_en' | 'proximas'>;

export type ProgramacionFmc = {
  id: number;
  cedula: string;
  nombre_paciente?: string;
  fecha_entrega: string;   // ISO YYYY-MM-DD
  estado: 'PROGRAMADA' | 'REPROGRAMADA' | 'ENTREGADA' | 'CANCELADA';
  nota: string;
  creado_por?: string;
  creado_en?: string;
  actualizado_por?: string;
  actualizado_en?: string;
};

export type EventoAuditoriaFmc = {
  id: number;
  fecha: string;
  actor_usuario: string;
  actor_nombre: string;
  actor_perfil: string;
  actor_origen: 'INTEGRA' | 'CLIENTE';
  accion: string;
  entidad: 'paciente' | 'programacion';
  cedula: string;
  detalle: {
    campos?: { campo: string; valor_anterior: any; valor_nuevo: any }[];
    snapshot?: Record<string, any>;
    resumen?: Record<string, any>;
    fila_n?: number;
  };
};

export type FiltrosPacientes = {
  q?: string;
  sede?: string;
  cedi?: string;
  ruta?: string;
  activo?: boolean | null;
};

const aParams = (f: FiltrosPacientes, skip = 0, limit = 100) => {
  const params: Record<string, any> = { skip, limit };
  if (f.q) params.q = f.q;
  if (f.sede) params.sede = f.sede;
  if (f.cedi) params.cedi = f.cedi;
  if (f.ruta) params.ruta = f.ruta;
  if (f.activo !== null && f.activo !== undefined) params.activo = f.activo;
  return params;
};

export const listarPacientesFmc = async (filtros: FiltrosPacientes = {}, skip = 0, limit = 100) => {
  const { data } = await api.get(`${RAIZ}/`, { params: aParams(filtros, skip, limit) });
  return data as { total: number; skip: number; limit: number; items: PacienteFmc[] };
};

export const obtenerPacienteFmc = async (cedula: string) => {
  const { data } = await api.get(`${RAIZ}/${cedula}`);
  return data as { paciente: PacienteFmc; proximas: ProgramacionFmc[]; historial: ProgramacionFmc[] };
};

export const crearPacienteFmc = async (paciente: PacienteFmcData) => {
  const { data } = await api.post(`${RAIZ}/crear`, paciente);
  return data as { mensaje: string; paciente: PacienteFmc };
};

export const editarPacienteFmc = async (cedula: string, paciente: PacienteFmcData) => {
  const { data } = await api.put(`${RAIZ}/editar`, { ...paciente, cedula }, { params: { cedula } });
  return data as { mensaje: string; paciente: PacienteFmc };
};

export const eliminarPacienteFmc = async (cedula: string) => {
  const { data } = await api.delete(`${RAIZ}/eliminar`, { params: { cedula } });
  return data as { mensaje: string };
};

export const reactivarPacienteFmc = async (cedula: string) => {
  const { data } = await api.post(`${RAIZ}/reactivar`, null, { params: { cedula } });
  return data as { mensaje: string; paciente?: PacienteFmc };
};

export const importarPacientesFmc = async (archivo: File) => {
  const form = new FormData();
  form.append('archivo', archivo);
  const { data } = await api.post(`${RAIZ}/importar-excel`, form,
    { headers: { 'Content-Type': 'multipart/form-data' } });
  return data as {
    mensaje: string;
    procesadas: { fila: number; cedula: string; accion: string }[];
    errores: { fila: number; cedula: string; detalle: string }[];
  };
};

export const exportarPacientesFmc = async (filtros: FiltrosPacientes = {}) => {
  const { data } = await api.get(`${RAIZ}/exportar-excel`,
    { params: aParams(filtros, 0, 100000), responseType: 'blob' });
  return data as Blob;
};

export const plantillaPacientesFmcUrl = `${RAIZ}/plantilla`;

// ── Programación de entregas (edición solo Integra) ──────────────────────────
export const obtenerProgramacionFmc = async (params: { cedula?: string; desde?: string; hasta?: string; historial?: boolean; limit?: number }) => {
  const { data } = await api.get(`${RAIZ}/programacion`, { params });
  return data as { total: number; desde: string; hasta: string; items: ProgramacionFmc[] };
};

export const agregarProgramacionFmc = async ( body: { cedula: string; fecha_entrega: string; nota?: string; estado?: string }) => {
  const { data } = await api.post(`${RAIZ}/programacion/agregar`, body);
  return data as { mensaje: string; programacion: ProgramacionFmc };
};

export const editarProgramacionFmc = async (
  id: number,
  body: { fecha_entrega?: string; estado?: string; nota?: string },
) => {
  const { data } = await api.put(`${RAIZ}/programacion/editar`, body, { params: { id } });
  return data as { mensaje: string; programacion: ProgramacionFmc };
};

export const eliminarProgramacionFmc = async (id: number) => {
  const { data } = await api.delete(`${RAIZ}/programacion/eliminar`, { params: { id } });
  return data as { mensaje: string };
};

export const importarProgramacionFmc = async (archivo: File) => {
  const form = new FormData();
  form.append('archivo', archivo);
  const { data } = await api.post(`${RAIZ}/programacion/importar-excel`, form,
    { headers: { 'Content-Type': 'multipart/form-data' } });
  return data as {
    mensaje: string;
    procesadas: { fila: number; cedula: string; fecha: string; accion: string }[];
    errores: { fila: number; cedula: string; detalle: string }[];
  };
};

export const plantillaProgramacionFmcUrl = `${RAIZ}/programacion/plantilla`;

// ── Auditoría (solo Integra) ──────────────────────────────────────────────────
export const obtenerAuditoriaFmc = async (params: { entidad?: string; cedula?: string; accion?: string; limit?: number; skip?: number } = {}) => {
  const { data } = await api.get(`${RAIZ}/auditoria`, { params });
  return data as { total: number; items: EventoAuditoriaFmc[] };
};

/** Descarga un blob como archivo (patrón cuentasPlaca/financiero). */
export const descargarBlob = (blob: Blob, nombre: string) => {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.URL.revokeObjectURL(url);
};

/** Descarga un endpoint protegido con Bearer como archivo. */
export const descargarConAuth = async (url: string, nombre: string) => {
  const token = window.localStorage.getItem('baseUsuarioAccessToken');
  const r = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!r.ok) throw new Error(`Descarga fallida (${r.status})`);
  descargarBlob(await r.blob(), nombre);
};
