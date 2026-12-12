// src/Funciones/ApiPedidos/http.ts
//
// (2026-12-11, auditoría de seguridad) Helper CENTRAL de autenticación para
// las llamadas al backend integrappi. Los routers migrados (otros-costos,
// cuentas-placa, indicadores-cliente, telemetría, baseusuarios CRUD) exigen
// `Authorization: Bearer <JWT>` — el token lo guarda LoginUsuarios en
// localStorage con 12 h de vida.
//
// Uso:
//   axios.get(url, { headers: authHeaders() })
//   fetch(url, { ...init, headers: conAuth(init?.headers) })
//   const api = crearApiAuth(); api.get(...)   // axios con Bearer automático

import axios from "axios";

/** Headers de autorización para axios: vacío si no hay token (el backend
 *  responde 401 y la página decide si redirige al login). */
export function authHeaders(): Record<string, string> {
  const token = typeof window !== 'undefined'
    ? window.localStorage.getItem('baseUsuarioAccessToken')
    : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Headers de autorización para fetch: preserva los headers existentes. */
export function conAuth(existing?: HeadersInit): Record<string, string> {
  const base: Record<string, string> = {};
  if (existing) {
    if (existing instanceof Headers) {
      existing.forEach((v, k) => { base[k] = v; });
    } else if (Array.isArray(existing)) {
      for (const [k, v] of existing) base[k] = v;
    } else {
      Object.assign(base, existing);
    }
  }
  return { ...base, ...authHeaders() };
}

/** ¿El error de axios/fetch es sesión vencida? (401 del backend). */
export function esSesionVencida(err: any): boolean {
  return err?.response?.status === 401;
}

/** Limpia el token vencido y manda al login. Para el manejo de error de las
 *  páginas migradas: evita quedarse en blanco cuando expira el JWT. */
export function expulsarALogin(): void {
  if (typeof window !== 'undefined') {
    window.localStorage.removeItem('baseUsuarioAccessToken');
    window.location.href = '/LoginUsuario';
  }
}

/** Instancia de axios con Bearer automático y expulsión a login en 401.
 *  Para las capas de API de los módulos migrados (otrosCostos, cuentasPlaca):
 *  reemplaza `axios.` por `api.` y no se toca ninguna llamada individual. */
export function crearApiAuth() {
  const api = axios.create();
  api.interceptors.request.use((config) => {
    const token = typeof window !== 'undefined'
      ? window.localStorage.getItem('baseUsuarioAccessToken')
      : null;
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  });
  api.interceptors.response.use(
    (respuesta) => respuesta,
    (err) => {
      if (err?.response?.status === 401) expulsarALogin();
      return Promise.reject(err);
    },
  );
  return api;
}
