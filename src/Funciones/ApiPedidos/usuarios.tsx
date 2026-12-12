import axios from "axios";
import { BaseUsuario, LoginRespuesta } from "./tipos";
import { authHeaders } from "./http";
import type { PerfilMeta } from "../perfilMeta";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL as string;
const BASE_URL = `${API_BASE}/baseusuarios`;

// Obtener perfiles distintos que existen en la colección
export const obtenerPerfilesDisponibles = async (): Promise<string[]> => {
  const res = await axios.get<string[]>(`${BASE_URL}/perfiles-disponibles`);
  return res.data;
};

// (2026-11-25) Matriz de perfiles con grupo/etiqueta/descripción (para el
// formulario agrupado de GestionUsuarios). Espejo del PERFILES_META del backend.
export const obtenerPerfilesMeta = async (): Promise<PerfilMeta[]> => {
  const res = await axios.get<PerfilMeta[]>(`${BASE_URL}/perfiles-meta`);
  return res.data;
};

// Obtener todos los usuarios
export const obtenerUsuarios = async (): Promise<BaseUsuario[]> => {
  const res = await axios.get<BaseUsuario[]>(`${BASE_URL}/`, { headers: authHeaders() });
  return res.data;
};

// Obtener usuario por ID
export const obtenerUsuarioPorId = async (id: string): Promise<BaseUsuario> => {
  const res = await axios.get<BaseUsuario>(`${BASE_URL}/${id}`, { headers: authHeaders() });
  return res.data;
};

// Crear usuario
export const crearUsuario = async (
  usuario: BaseUsuario
): Promise<{ mensaje: string; usuario: BaseUsuario }> => {
  const res = await axios.post<{ mensaje: string; usuario: BaseUsuario }>(`${BASE_URL}/`, usuario, {
    headers: authHeaders(),
  });
  return res.data;
};

// Actualizar usuario por ID
export const actualizarUsuario = async (
  id: string,
  usuario: BaseUsuario
): Promise<{ mensaje: string; usuario: BaseUsuario }> => {
  const res = await axios.put<{ mensaje: string; usuario: BaseUsuario }>(`${BASE_URL}/${id}`, usuario, {
    headers: authHeaders(),
  });
  return res.data;
};

// Activar o desactivar usuario
export const toggleActivoUsuario = async (
  id: string,
  activo: boolean
): Promise<{ mensaje: string; activo: boolean }> => {
  const res = await axios.patch<{ mensaje: string; activo: boolean }>(
    `${BASE_URL}/${id}/activo`,
    { activo },
    { headers: authHeaders() }
  );
  return res.data;
};

// Actualizar perfil de un usuario
export const actualizarPerfilUsuario = async (
  id: string,
  perfil: string
): Promise<{ mensaje: string; perfil: string }> => {
  const res = await axios.patch<{ mensaje: string; perfil: string }>(
    `${BASE_URL}/${id}/perfil`,
    { perfil },
    { headers: authHeaders() }
  );
  return res.data;
};

// Perfiles adicionales (2026-10-15): p. ej. OPERATIVO que también es Padrino
// (portal de Seguridad en modo simplificado). El perfil principal no cambia.
export const actualizarPerfilesAdicionales = async (
  id: string,
  perfiles_adicionales: string[]
): Promise<{ mensaje: string; perfiles_adicionales: string[] }> => {
  const res = await axios.patch<{ mensaje: string; perfiles_adicionales: string[] }>(
    `${BASE_URL}/${id}/perfiles-adicionales`,
    { perfiles_adicionales },
    { headers: authHeaders() }
  );
  return res.data;
};

// Actualizar datos básicos (nombre, correo, regional, celular, clave opcional, usuario opcional)
export const actualizarDatosUsuario = async (
  id: string,
  datos: {
    nombre: string; correo?: string; regional: string; celular?: string;
    clave?: string; usuario?: string;
    // Interruptores de notificaciones (None/undefined = no cambiar)
    notificar_otros_costos?: boolean;
    notificar_placas?: boolean;
    notificar_revisiones?: boolean;
  }
): Promise<{ mensaje: string; usuario: BaseUsuario }> => {
  const res = await axios.patch<{ mensaje: string; usuario: BaseUsuario }>(
    `${BASE_URL}/${id}/datos`,
    datos,
    { headers: authHeaders() }
  );
  return res.data;
};

// Actualizar notificaciones MC de un usuario
export const actualizarNotificacionesMcUsuario = async (
  id: string,
  notificaciones_mc: string[]
): Promise<{ mensaje: string; notificaciones_mc: string[] }> => {
  const res = await axios.patch<{ mensaje: string; notificaciones_mc: string[] }>(
    `${BASE_URL}/${id}/notificaciones_mc`,
    { notificaciones_mc },
    { headers: authHeaders() }
  );
  return res.data;
};

// Actualizar clientes permitidos de un usuario
export const actualizarClientesUsuario = async (
  id: string,
  clientes: string[]
): Promise<{ mensaje: string; clientes: string[] }> => {
  const res = await axios.patch<{ mensaje: string; clientes: string[] }>(
    `${BASE_URL}/${id}/clientes`,
    { clientes },
    { headers: authHeaders() }
  );
  return res.data;
};

// Actualizar alcance de aprobación por cliente en Otros Costos ([] = TODOS)
export const actualizarClientesAprobacion = async (
  id: string,
  clientes_aprobacion: string[]
): Promise<{ mensaje: string; clientes_aprobacion: string[]; todos: boolean }> => {
  const res = await axios.patch<{ mensaje: string; clientes_aprobacion: string[]; todos: boolean }>(
    `${BASE_URL}/${id}/clientes-aprobacion`,
    { clientes_aprobacion },
    { headers: authHeaders() }
  );
  return res.data;
};

// (2026-10-29) Clientes asignables del catálogo clientes_siscore (NITs) que el
// usuario puede ver — aplicable a CUALQUIER perfil. El backend deriva de aquí
// los portales clásicos (clientes: KABI/MEDICAL_CARE).
export const actualizarClientesSiscore = async (
  id: string,
  clientes_siscore: string[]
): Promise<{ mensaje: string; clientes_siscore: string[]; clientes: string[] }> => {
  const res = await axios.patch<{ mensaje: string; clientes_siscore: string[]; clientes: string[] }>(
    `${BASE_URL}/${id}/clientes-siscore`,
    { clientes_siscore },
    { headers: authHeaders() }
  );
  return res.data;
};

// Catálogo clientes_siscore para poblar el selector de asignación
export interface ClienteSiscore {
  id: string;
  entidad: string;
  razon: string;
  nit: string;
}

export const obtenerClientesSiscore = async (): Promise<ClienteSiscore[]> => {
  const res = await axios.get<ClienteSiscore[]>(`${API_BASE}/clientes-siscore/`);
  return res.data;
};

// Login de usuario
export const loginUsuario = async (
  usuario: string,
  clave: string
): Promise<LoginRespuesta> => {
  const res = await axios.post<LoginRespuesta>(`${BASE_URL}/login`, {
    usuario,
    clave,
  });
  return res.data;
};

// Login de Conductor
export const loginConductor = async (
  usuario: string,
  clave: string
): Promise<LoginRespuesta> => {
  const res = await axios.post<LoginRespuesta>(`${API_BASE}/conductores/login`, {
    usuario,
    clave,
  });
  return res.data;
};
