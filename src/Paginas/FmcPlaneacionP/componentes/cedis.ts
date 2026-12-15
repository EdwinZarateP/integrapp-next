// src/Paginas/FmcPlaneacionP/componentes/cedis.ts
//
// Los CEDIs se llaman POR NOMBRE en toda la pantalla de planeación (decisión
// del usuario 2026-12-15). El catálogo fmc.divipolas puede traer el código
// COxx (mapa de GestionPedidosV3P) o ya el nombre: este helper traduce lo
// primero y deja pasar lo segundo. «SIN CEDI» (pacientes sin divipola en
// catálogo) se muestra tal cual.

export const CODIGO_A_CEDI: Record<string, string> = {
  CO04: 'BARRANQUILLA',
  CO05: 'CALI',
  CO06: 'BUCARAMANGA',
  CO07: 'FUNZA',
  CO09: 'MEDELLIN',
};

/** 'CO07' → 'FUNZA'; 'FUNZA' → 'FUNZA'; '' → 'SIN CEDI'. */
export const nombreCedi = (cedi: string | null | undefined): string => {
  const v = String(cedi || '').trim().toUpperCase();
  if (!v) return 'SIN CEDI';
  return CODIGO_A_CEDI[v] || v;
};

/** Orden de muestra pedido por el usuario (2026-12-15): FUNZA primero y el
 *  resto después; lo desconocido va al final alfabético. */
export const ORDEN_CEDIS = ['FUNZA', 'BARRANQUILLA', 'CALI', 'MEDELLIN', 'BUCARAMANGA'];

export const ordenarCedis = (cedis: string[]): string[] => {
  const pos = (c: string) => {
    const i = ORDEN_CEDIS.indexOf(nombreCedi(c));
    return i === -1 ? ORDEN_CEDIS.length : i;
  };
  return [...cedis].sort((a, b) => pos(a) - pos(b) || a.localeCompare(b));
};
