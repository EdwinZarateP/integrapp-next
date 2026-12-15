// src/Paginas/FmcPlaneacionP/componentes/rutas.ts
//
// Color determinístico por RUTA: cada ruta siempre el mismo tono en chips del
// calendario y tablas (la persona aprende «azul = R1 NORTE»). La paleta vive
// en estilos.css como clases FPL-chip--ruta-0..7.

export const CANTIDAD_COLORES_RUTA = 8;

export const hashRuta = (ruta: string | null | undefined): number => {
  const s = String(ruta || '').trim().toUpperCase() || 'SINRUTA';
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) >>> 0;
  }
  return h % CANTIDAD_COLORES_RUTA;
};
