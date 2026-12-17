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

// ── Alcance del movimiento (2026-12-17, decisión del usuario) ─────────────────
// Solo se puede mover una entrega hasta 3 DÍAS DESPACHABLES de distancia de su
// fecha actual (del 5 al 9 ene-2027 son 4 despachables → prohibido). Los
// DOMINGOS y FESTIVOS del rango NO cuentan (cruzar un domingo largo no consume
// alcance). El backend lo valida de verdad en /fmc/planeacion/mover y
// /mover-varios; esto es el blindaje visual — usa las banderas domingo/festivo
// de los días del tablero (si una fecha del rato no está en el tablero, solo
// descuenta domingos, que se derivan de la fecha misma).
export const MAX_DIAS_MOVIMIENTO = 3;

type DiaDespachable = { fecha: string; domingo: boolean; festivo: boolean };

const sumarDia = (iso: string, paso: number): string => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + paso));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
};

export const distanciaDespachable = (dias: DiaDespachable[], origen: string, destino: string): number => {
  const porFecha = new Map(dias.map(d => [d.fecha.slice(0, 10), d]));
  const paso = destino.slice(0, 10) >= origen.slice(0, 10) ? 1 : -1;
  let n = 0;
  let f = origen.slice(0, 10);
  const fin = destino.slice(0, 10);
  while (f !== fin) {
    f = sumarDia(f, paso);
    const info = porFecha.get(f);
    const despachable = info
      ? !(info.domingo || info.festivo)
      : new Date(Date.parse(f + 'T00:00:00')).getUTCDay() !== 0;
    if (despachable) n += 1;
  }
  return n;
};

export const dentroDeAlcance = (dias: DiaDespachable[], origen: string, destino: string): boolean =>
  distanciaDespachable(dias, origen, destino) <= MAX_DIAS_MOVIMIENTO;
