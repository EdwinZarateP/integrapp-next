'use client';
// src/Paginas/FmcPlaneacionP/componentes/TableroCalendario.tsx
//
// Calendario mensual del tablero: cada celda-día es una ZONA DE SOLTAR y cada
// paciente un chip ARRASTRABLE (drag & drop HTML5 nativo, patrón
// DisenoServicio — el payload viaja en el estado React, no en dataTransfer).
// Los chips van coloreados por RUTA y colapsados («+n») para que días con
// muchos pacientes no revienten la grilla.

import { useState } from 'react';
import type { DiaTablero, PacienteTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import { hashRuta } from './rutas';
import { nombreCedi } from './cedis';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  tablero: TableroPlaneacion | null;
  cargando: boolean;
  moviendo: boolean;
  fechaResaltada?: string | null;
  onSoltar: (dia: DiaTablero, paciente: PacienteTablero) => void;
  onQuitarResalte: () => void;
};

const DIAS_CABECERA = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const CHIPS_VISIBLES = 6;

const TableroCalendario: React.FC<Props> = ({ tablero, cargando, moviendo, fechaResaltada, onSoltar, onQuitarResalte }) => {
  const [arrastrando, setArrastrando] = useState<PacienteTablero | null>(null);
  const [sobreFecha, setSobreFecha] = useState<string | null>(null);

  if (cargando) return <div className="FP-cargando">Cargando el tablero…</div>;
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
          return (
            <div
              key={dia.fecha}
              className={[
                'FPL-celda',
                noDespachable ? 'FPL-celda--noDespachable' : '',
                fechaResaltada === dia.fecha ? 'FPL-celda--resaltada' : '',
                sobreFecha === dia.fecha && arrastrando && arrastrando.id !== undefined ? 'FPL-celda--sobre' : '',
              ].join(' ')}
              onDragOver={e => { if (arrastrando) { e.preventDefault(); setSobreFecha(dia.fecha); } }}
              onDragLeave={() => setSobreFecha(f => (f === dia.fecha ? null : f))}
              onDrop={e => {
                e.preventDefault();
                setSobreFecha(null);
                if (arrastrando) { onSoltar(dia, arrastrando); setArrastrando(null); }
              }}
              onClick={() => fechaResaltada === dia.fecha && onQuitarResalte()}
            >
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
                {dia.pacientes.slice(0, CHIPS_VISIBLES).map(p => (
                  <span
                    key={p.id}
                    className={`FP-chip FPL-chip FPL-chip--ruta-${hashRuta(p.ruta)}`
                      + (arrastrando?.id === p.id ? ' FPL-chip--arrastrando' : '')
                      + (p.estado === 'ENTREGADA' ? ' FPL-chip--entregada' : '')}
                    draggable
                    onDragStart={() => setArrastrando(p)}
                    onDragEnd={() => setArrastrando(null)}
                    title={`${p.nombre || 'Sin nombre'} · ${p.cedula} · ${p.ruta || 'sin ruta'} · ${nombreCedi(p.cedi)}${p.estado === 'ENTREGADA' ? ' · ENTREGADA (no se mueve)' : ''}`}
                  >
                    {p.nombre ? p.nombre.split(' ')[0] : p.cedula.slice(-4)}
                  </span>
                ))}
                {dia.pacientes.length > CHIPS_VISIBLES && (
                  <span className="FPL-chip FPL-chip--mas" title={`${dia.pacientes.length - CHIPS_VISIBLES} pacientes más`}>
                    +{dia.pacientes.length - CHIPS_VISIBLES}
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
