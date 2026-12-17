'use client';
// src/Paginas/FmcPlaneacionP/componentes/graficoRutas.tsx
//
// Datos y tooltip compartidos del gráfico APILADO POR RUTA: cada barra del día
// se arma con un segmento por ruta (el mismo color dentro del gráfico), para
// ver de un golpe cuántas rutas se atienden cada día por CEDI.

import type { DiaTablero } from '@/Funciones/ApiPedidos/apiFmc';

/** Paleta fija de rutas (10 tonos distinguibles; cicla si hay más rutas). */
export const PALETA_RUTAS = [
  '#14568f', '#1b7e20', '#c77800', '#c0392b', '#6a3fb5',
  '#00838f', '#c2185b', '#6d4c41', '#546e7a', '#b8860b',
];

export type DatoRutaDia = {
  fecha: string;
  dia: number;
  total: number;
  noDespachable: boolean;
  [ruta: string]: string | number | boolean;
};

/** Escala fija de 50 en el eje Y (2026-12-16, pedido del usuario): techo del
 *  dominio redondeado al múltiplo de 50 superior + ticks cada 50 — cada raya
 *  horizontal de la cuadrícula marca 50 pacientes. */
export const escalaCincuenta = (max: number) => {
  const techo = Math.ceil(max / 50) * 50;
  const ticks: number[] = [];
  for (let v = 0; v <= techo; v += 50) ticks.push(v);
  return { techo, ticks };
};

/** Une los días del mes con el conteo por ruta del CEDI (clave = nombre de
 *  ruta). Devuelve también la lista de rutas y el color determinístico de
 *  cada una dentro del gráfico. */
export const construirDatosRutas = (dias: DiaTablero[], cedi: string) => {
  const rutas = new Set<string>();
  const datos: DatoRutaDia[] = dias.map(d => {
    const fila: DatoRutaDia = {
      fecha: d.fecha,
      dia: Number(d.fecha.slice(8, 10)),
      total: d.por_cedi[cedi] || 0,
      noDespachable: d.domingo || d.festivo,
    };
    for (const p of d.pacientes) {
      if (p.cedi !== cedi) continue;
      const r = p.ruta?.trim() || 'SIN RUTA';
      rutas.add(r);
      fila[r] = ((fila[r] as number) || 0) + 1;
    }
    return fila;
  });
  const listaRutas = [...rutas].sort((a, b) => a.localeCompare(b));
  const colorDe = (r: string) => PALETA_RUTAS[listaRutas.indexOf(r) % PALETA_RUTAS.length];
  return { datos, rutas: listaRutas, colorDe };
};

/** Tick del eje X que pinta de ROJO (y en negrita) el número de los días NO
 *  despachables (domingo/festivo) — se ve de un golpe dónde no arrastrar
 *  pacientes. Fábrica: recibe los datos del gráfico para resolver la bandera
 *  de cada día y el tamaño de letra del eje. El +4 separa el número de la
 *  raya del eje (el tick custom dibuja la base del texto justo sobre ella). */
export const tickDias = (datos: DatoRutaDia[], fontSize: number) =>
  function TickDia(props: any) {
    const { x, y, payload } = props;
    const noDespachable = datos.find(d => d.dia === payload.value)?.noDespachable;
    return (
      <text x={x} y={y + 4} textAnchor="middle" fontSize={fontSize}
        fill={noDespachable ? '#d9534f' : '#35505a'}
        fontWeight={noDespachable ? 700 : 400}>
        {payload.value}
      </text>
    );
  };

type PropsTooltip = {
  active?: boolean;
  payload?: any[];
  rutas: string[];
  colorDe: (r: string) => string;
  cediNombre: string;
};

/** Tooltip propio: desglose por ruta con su color + total del día. */
export const RutasTooltip: React.FC<PropsTooltip> = ({ active, payload, rutas, colorDe, cediNombre }) => {
  if (!active || !payload?.length) return null;
  const fila = payload[0].payload as DatoRutaDia;
  // De MAYOR a menor cantidad de pacientes (empate → alfabético), para leer de
  // un golpe qué ruta pesa más ese día (2026-12-17, pedido del usuario).
  const conPacientes = rutas
    .filter(r => Number(fila[r] || 0) > 0)
    .sort((a, b) => Number(fila[b] || 0) - Number(fila[a] || 0) || a.localeCompare(b));
  return (
    <div className="FPL-tooltip">
      <b>Día {fila.dia} · {fila.total} paciente{fila.total === 1 ? '' : 's'} de {cediNombre}</b>
      {fila.noDespachable && <div className="FPL-tooltipNoDesp">⚠ día no despachable</div>}
      <div className="FPL-tooltipRutas">
        {conPacientes.length === 0
          ? <span>Sin pacientes de {cediNombre} este día.</span>
          : conPacientes.map(r => (
            <span key={r}><i style={{ background: colorDe(r) }} /> {r}: <b>{String(fila[r])}</b></span>
          ))}
      </div>
      <div className="FPL-tooltipTotal">{conPacientes.length} ruta{conPacientes.length === 1 ? '' : 's'} atendida{conPacientes.length === 1 ? '' : 's'} ese día</div>
    </div>
  );
};
