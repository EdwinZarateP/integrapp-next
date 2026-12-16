'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalDiaAmpliado.tsx
//
// (2026-12-16) Día AMPLIADO: a la IZQUIERDA el día en grande con sus rutas y,
// dentro de cada ruta, las CIUDADES que la componen (con su conteo) — todo
// arrastrable; a la DERECHA el calendario del mes con los días como zonas de
// soltar: la persona elige el grupo (ruta o ciudad) y lo suelta en el día
// destino; la página le pregunta cuántos pacientes mover.

import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import type { DiaTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import { hashRuta } from './rutas';
import { nombreCedi } from './cedis';
import type { ArrastreOrigen } from './TableroCalendario';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  tablero: TableroPlaneacion;
  fecha: string;
  moviendo: boolean;
  /** Visualizadores (OPERATIVO/CONTROL): chips sin drag ni drop. */
  soloLectura?: boolean;
  alCerrar: () => void;
  onSoltar: (dia: DiaTablero, origen: ArrastreOrigen) => void;
};

type CiudadDia = { municipio: string; n: number };
type RutaDia = { ruta: string; n: number; ciudades: CiudadDia[] };

/** Agrupa por ruta y, dentro de cada ruta, por ciudad (mayor conteo primero). */
const agruparRutasYCiudades = (
  pacientes: { nombre: string; ruta: string; municipio: string; estado: string }[],
): RutaDia[] => {
  const rutas = new Map<string, RutaDia>();
  for (const p of pacientes) {
    if (p.estado === 'ENTREGADA') continue;
    const claveR = p.ruta?.trim() || 'SIN RUTA';
    const claveM = p.municipio?.trim() || 'SIN CIUDAD';
    const r = rutas.get(claveR) || { ruta: claveR, n: 0, ciudades: [] };
    r.n += 1;
    let c = r.ciudades.find(x => x.municipio === claveM);
    if (!c) { c = { municipio: claveM, n: 0 }; r.ciudades.push(c); }
    c.n += 1;
    rutas.set(claveR, r);
  }
  for (const r of rutas.values()) r.ciudades.sort((a, b) => b.n - a.n || a.municipio.localeCompare(b.municipio));
  return [...rutas.values()].sort((a, b) => b.n - a.n || a.ruta.localeCompare(b.ruta));
};

const DIAS_CABECERA = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const ModalDiaAmpliado: React.FC<Props> = ({ tablero, fecha, moviendo, soloLectura = false, alCerrar, onSoltar }) => {
  const [arrastrando, setArrastrando] = useState<ArrastreOrigen | null>(null);
  const [sobreFecha, setSobreFecha] = useState<string | null>(null);

  const dia = useMemo(() => tablero.dias.find(d => d.fecha === fecha) || null, [tablero, fecha]);
  const rutas = useMemo(() => (dia ? agruparRutasYCiudades(dia.pacientes) : []), [dia]);

  if (!dia) return null;

  const fechaLarga = format(parseISO(fecha), "EEEE d 'de' MMMM 'de' yyyy", { locale: es });
  const celdas: (DiaTablero | null)[] = [
    ...Array.from({ length: tablero.dias[0].dia_semana }, () => null),
    ...tablero.dias,
  ];

  const arrastrarRuta = (r: RutaDia) => setArrastrando({
    fecha, ruta: r.ruta, municipio: '', sinMunicipio: false,
    disponibles: r.n, etiqueta: `Ruta ${r.ruta}`,
  });
  const arrastrarCiudad = (r: RutaDia, c: CiudadDia) => setArrastrando({
    fecha, ruta: '', municipio: c.municipio, sinMunicipio: c.municipio === 'SIN CIUDAD',
    disponibles: c.n, etiqueta: `${c.municipio} (ruta ${r.ruta})`,
  });

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div className="FP-modal FPL-modalDia">
        {/* ── IZQUIERDA: el día en grande ── */}
        <div className="FPL-diaPanel">
          <h3 className="FPL-diaTitulo">{fechaLarga}</h3>
          <div className="FPL-diaMeta">
            <span className="FPL-diaTotal">{dia.total} paciente{dia.total === 1 ? '' : 's'}</span>
            {Object.entries(dia.por_cedi).map(([cedi, n]) => (
              <span key={cedi} className="FP-chip">{nombreCedi(cedi)}: {n}</span>
            ))}
            {(dia.domingo || dia.festivo) && (
              <span className="FP-chip FP-chip--cancelada">
                {dia.domingo ? 'DOMINGO' : 'FESTIVO'} — no despachable
              </span>
            )}
          </div>
          <p className="FP-suave FPL-diaAyuda">
            {soloLectura
              ? 'Vista de solo lectura (su perfil no edita la planeación).'
              : 'Arrastre una RUTA o una CIUDAD hacia un día del calendario de la derecha…'}
          </p>

          <div className="FPL-diaRutas">
            {rutas.length === 0 && <span className="FP-suave">Sin pacientes movibles este día.</span>}
            {rutas.map(r => (
              <div key={r.ruta} className="FPL-diaRutaCard">
                <span
                  className={`FP-chip FPL-chip FPL-chip--ruta-${hashRuta(r.ruta)} FPL-chip--grande`
                    + (arrastrando?.etiqueta === `Ruta ${r.ruta}` ? ' FPL-chip--arrastrando' : '')}
                  draggable={!soloLectura}
                  onDragStart={() => { if (!soloLectura) arrastrarRuta(r); }}
                  onDragEnd={() => setArrastrando(null)}
                  title={`Arrastre la RUTA COMPLETA (${r.n} pacientes) a otro día`}>
                  {r.ruta} · {r.n}
                </span>
                <div className="FPL-diaCiudades">
                  {r.ciudades.map(c => (
                    <span
                      key={c.municipio}
                      className={`FP-chip FPL-chip--ciudad FPL-chip--ruta-${hashRuta(r.ruta)}`
                        + (arrastrando?.municipio === c.municipio && arrastrando?.fecha === fecha ? ' FPL-chip--arrastrando' : '')}
                      draggable={!soloLectura}
                      onDragStart={() => { if (!soloLectura) arrastrarCiudad(r, c); }}
                      onDragEnd={() => setArrastrando(null)}
                      title={`Arrastre la ciudad ${c.municipio} (${c.n} paciente${c.n === 1 ? '' : 's'}) a otro día`}>
                      {c.municipio} · {c.n}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* ── DERECHA: calendario para elegir el día destino ── */}
        <div className="FPL-diaCalendario">
          <h4>{format(parseISO(tablero.mes + '-01'), 'MMMM yyyy', { locale: es })}</h4>
          <span className="FP-suave">Suelte aquí el grupo elegido</span>
          <div className="FPL-calHead">
            {DIAS_CABECERA.map((d, i) => <span key={i}>{d}</span>)}
          </div>
          <div className={arrastrando || moviendo ? 'FPL-diaCalGrid FPL-calGrid--arrastrando' : 'FPL-diaCalGrid'}
            onDragEnd={() => { setArrastrando(null); setSobreFecha(null); }}>
            {celdas.map((c, i) => {
              if (!c) return <div key={`v-${i}`} className="FPL-diaCalCelda" />;
              const num = Number(c.fecha.slice(8, 10));
              const noDespachable = c.domingo || c.festivo;
              const esOrigen = c.fecha === fecha;
              return (
                <div
                  key={c.fecha}
                  className={[
                    'FPL-diaCalCelda',
                    noDespachable ? 'FPL-celda--noDespachable' : '',
                    esOrigen ? 'FPL-diaCalCelda--origen' : '',
                    sobreFecha === c.fecha && arrastrando ? 'FPL-celda--sobre' : '',
                  ].join(' ')}
                  onDragOver={e => { if (!soloLectura && arrastrando) { e.preventDefault(); setSobreFecha(c.fecha); } }}
                  onDragLeave={() => setSobreFecha(f => (f === c.fecha ? null : f))}
                  onDrop={e => {
                    e.preventDefault();
                    setSobreFecha(null);
                    if (!soloLectura && arrastrando && !esOrigen) { onSoltar(c, arrastrando); setArrastrando(null); }
                  }}>
                  <b>{num}</b>
                  {c.total > 0 && (
                    <span className={c.fecha === fecha ? 'FPL-contador' : 'FPL-diaCalTotal'}
                      title={Object.entries(c.por_cedi).map(([ce, n]) => `${nombreCedi(ce)}: ${n}`).join(' · ')}>
                      {c.total}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="FPL-diaLeyenda">
            <span><i className="FPL-leyOrigen" /> día de origen</span>
            <span><i className="FPL-leyNoDesp" /> domingo/festivo</span>
          </div>
        </div>

        <div className="FP-modalPie">
          <button className="FP-btn" onClick={alCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

export default ModalDiaAmpliado;
