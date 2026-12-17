'use client';
// src/Paginas/FmcPlaneacionP/componentes/TableroCalendario.tsx
//
// Calendario mensual del tablero: cada día muestra sus RUTAS con cuántos
// pacientes tiene (chip «RUTA · n», color determinístico por ruta). La RUTA
// es lo que se arrastra (drag & drop HTML5 nativo, patrón DisenoServicio):
// al soltarla en otro día, la página pregunta CUÁNTOS pacientes mover.

import { useState } from 'react';
import type { DiaTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import { hashRuta, dentroDeAlcance } from './rutas';
import { nombreCedi } from './cedis';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

/** Lo que viaja en el arrastre: el grupo elegido (RUTA o CIUDAD), su día de
 *  origen y cuántos pacientes movibles tiene ahí (para el tope del
 *  «¿cuántos?»). municipio sinMunicipio=true = el grupo «SIN CIUDAD». */
export type ArrastreOrigen = {
  fecha: string;
  ruta: string;
  municipio: string;
  sinMunicipio: boolean;
  disponibles: number;
  etiqueta: string;   // «Ruta R1 NORTE» / «MOSQUERA (R1 NORTE)»
};

type Props = {
  tablero: TableroPlaneacion | null;
  moviendo: boolean;
  /** Visualizadores (OPERATIVO/CONTROL): chips sin drag ni drop. */
  soloLectura?: boolean;
  fechaResaltada?: string | null;
  onSoltar: (dia: DiaTablero, origen: ArrastreOrigen) => void;
  onAbrirDia: (fecha: string) => void;
  onQuitarResalte: () => void;
};

const DIAS_CABECERA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
/** Máx rutas visibles por celda: con el chip «+n rutas» llenan ~2 filas —
 *  más genera ruido visual; el detalle vive en el día ampliado (⤢). */
const RUTAS_VISIBLES = 3;

type RutaDia = { ruta: string; n: number; nombres: string[] };

/** Agrupa los pacientes del día por ruta (mayor conteo primero, luego
 *  alfabético) — cada grupo es un chip arrastrable. */
const agruparPorRuta = (pacientes: { nombre: string; ruta: string; estado: string }[]): RutaDia[] => {
  const mapa = new Map<string, RutaDia>();
  for (const p of pacientes) {
    if (p.estado === 'ENTREGADA') continue;   // las entregadas no se mueven
    const clave = p.ruta?.trim() || 'SIN RUTA';
    const g = mapa.get(clave) || { ruta: clave, n: 0, nombres: [] };
    g.n += 1;
    if (g.nombres.length < 8) g.nombres.push(p.nombre?.trim() || 'Sin nombre');
    mapa.set(clave, g);
  }
  return [...mapa.values()].sort((a, b) => b.n - a.n || a.ruta.localeCompare(b.ruta));
};

const TableroCalendario: React.FC<Props> = ({ tablero, moviendo, soloLectura = false, fechaResaltada, onSoltar, onAbrirDia, onQuitarResalte }) => {
  const [arrastrando, setArrastrando] = useState<ArrastreOrigen | null>(null);
  const [sobreFecha, setSobreFecha] = useState<string | null>(null);

  // (2026-12-17) La primera carga la cubre el esqueleto de la página; durante
  // una re-consulta (mes/filtros) se mantiene pintado el tablero anterior en
  // vez de reemplazarlo por un texto de carga.
  if (!tablero) return null;

  const dias = tablero.dias;
  if (dias.length === 0) return null;

  // Celdas vacías al inicio (el mes arranca en lunes = columna 0).
  const celdas: (DiaTablero | null)[] = [
    ...Array.from({ length: dias[0].dia_semana }, () => null),
    ...dias,
  ];

  /** ¿Algún CEDI visible supera su tope ese día? (para pintar el contador). */
  const excedeTope = (dia: DiaTablero): boolean =>
    Object.entries(dia.por_cedi).some(([cedi, n]) => (tablero.topes[cedi] || 0) > 0 && n > tablero.topes[cedi]);

  return (
    <div className="FPL-calendario" onDragEnd={() => { setArrastrando(null); setSobreFecha(null); }}>
      <div className="FPL-calHead">
        {DIAS_CABECERA.map(d => <span key={d}>{d}</span>)}
      </div>
      <div className={moviendo || arrastrando ? 'FPL-calGrid FPL-calGrid--arrastrando' : 'FPL-calGrid'}>
        {celdas.map((dia, i) => {
          if (!dia) return <div key={`vacio-${i}`} className="FPL-celda FPL-celda--vacia" />;
          const num = Number(dia.fecha.slice(8, 10));
          const noDespachable = dia.domingo || dia.festivo;
          const excede = excedeTope(dia);
          const rutasDia = agruparPorRuta(dia.pacientes);
          // (2026-12-17) Alcance máximo 3 días DESPACHABLES (domingos/festivos
          // no cuentan): los días fuera de alcance se atenúan y no aceptan drop.
          const fueraAlcance = Boolean(arrastrando)
            && !dentroDeAlcance(tablero.dias, arrastrando!.fecha, dia.fecha);
          return (
            <div
              key={dia.fecha}
              className={[
                'FPL-celda',
                noDespachable ? 'FPL-celda--noDespachable' : '',
                fechaResaltada === dia.fecha ? 'FPL-celda--resaltada' : '',
                sobreFecha === dia.fecha && arrastrando ? 'FPL-celda--sobre' : '',
                fueraAlcance ? 'FPL-celda--fueraAlcance' : '',
              ].join(' ')}
              onDragOver={e => { if (!soloLectura && arrastrando && !fueraAlcance) { e.preventDefault(); setSobreFecha(dia.fecha); } }}
              onDragLeave={() => setSobreFecha(f => (f === dia.fecha ? null : f))}
              onDrop={e => {
                e.preventDefault();
                setSobreFecha(null);
                if (!soloLectura && arrastrando && !fueraAlcance) { onSoltar(dia, arrastrando); setArrastrando(null); }
              }}
              onClick={() => fechaResaltada === dia.fecha && onQuitarResalte()}
              onDoubleClick={e => { e.stopPropagation(); onAbrirDia(dia.fecha); }}
              title="Doble clic: ampliar el día (rutas, ciudades y calendario para soltar)"
            >
              {/* Sello diagonal de días no despachables (2026-12-16). */}
              {dia.festivo && <span className="FPL-sello FPL-sello--festivo">FESTIVO</span>}
              {dia.domingo && !dia.festivo && <span className="FPL-sello FPL-sello--domingo">DOMINGO</span>}
              <div className="FPL-celdaHead">
                <span className="FPL-diaNum">{num}</span>
                {noDespachable && (
                  <span className="FPL-marcaNoDespachable" title={dia.festivo ? 'Festivo colombiano' : 'Domingo'}>
                    {dia.festivo ? '★' : 'D'}
                  </span>
                )}
                {dia.total > 0 && (
                  <span className={excede ? 'FPL-contador FPL-contador--rojo' : 'FPL-contador'}
                    title={Object.entries(dia.por_cedi).map(([c, n]) => `${nombreCedi(c)}: ${n}`).join(' · ')}>
                    {dia.total}
                  </span>
                )}
              </div>
              <div className="FPL-chips">
                {rutasDia.slice(0, RUTAS_VISIBLES).map(r => (
                  <span
                    key={r.ruta}
                    className={`FP-chip FPL-chip FPL-chip--ruta-${hashRuta(r.ruta)}`
                      + (arrastrando?.ruta === r.ruta && arrastrando?.fecha === dia.fecha ? ' FPL-chip--arrastrando' : '')}
                    draggable={!soloLectura}
                    onDragStart={() => { if (!soloLectura) setArrastrando({
                      fecha: dia.fecha, ruta: r.ruta, municipio: '', sinMunicipio: false,
                      disponibles: r.n, etiqueta: `Ruta ${r.ruta}`,
                    }); }}
                    onDragEnd={() => setArrastrando(null)}
                    title={`${r.ruta} · ${r.n} paciente${r.n === 1 ? '' : 's'} este día\nArrastre para mover a otro día:\n${r.nombres.join(', ')}${r.n > r.nombres.length ? ` …(+${r.n - r.nombres.length})` : ''}`}
                  >
                    {r.ruta} · {r.n}
                  </span>
                ))}
                {rutasDia.length > RUTAS_VISIBLES && (
                  <span className="FPL-chip FPL-chip--mas" title={`${rutasDia.length - RUTAS_VISIBLES} rutas más: ${rutasDia.slice(RUTAS_VISIBLES).map(r => r.ruta).join(', ')}`}>
                    +{rutasDia.length - RUTAS_VISIBLES} rutas
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default TableroCalendario;
