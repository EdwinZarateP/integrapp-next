'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalGraficoCedi.tsx
//
// Ampliación del gráfico de un CEDI (patrón FP-overlay): BarChart grande
// APILADO POR RUTA con la línea del tope y leyenda de rutas +, al hacer clic
// en una barra, la LISTA DE PACIENTES de ese día (con su ruta) debajo.

import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import type { DiaTablero } from '@/Funciones/ApiPedidos/apiFmc';
import { construirDatosRutas, escalaCincuenta, RutasTooltip } from './graficoRutas';
import { hashRuta } from './rutas';
import { nombreCedi } from './cedis';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  cedi: string;
  dias: DiaTablero[];
  tope: number;
  fechaResaltada?: string | null;
  onClicDia: (fecha: string) => void;
  alCerrar: () => void;
};

const ModalGraficoCedi: React.FC<Props> = ({ cedi, dias, tope, fechaResaltada, onClicDia, alCerrar }) => {
  const { datos, rutas, colorDe } = useMemo(() => construirDatosRutas(dias, cedi), [dias, cedi]);
  const [diaSel, setDiaSel] = useState<string | null>(fechaResaltada || null);

  const clicBarra = (fecha: string) => {
    setDiaSel(fecha === diaSel ? null : fecha);
    onClicDia(fecha);
  };

  const diaDetalle = dias.find(d => d.fecha === diaSel);
  const pacientesDia = (diaDetalle?.pacientes || []).filter(p => p.cedi === cedi);
  const max = Math.max(tope, ...datos.map(d => d.total), 1);
  const { techo, ticks } = escalaCincuenta(max);
  const cediNombre = nombreCedi(cedi);

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div className="FP-modal FPL-modalGrafico">
        <h3>📊 {cediNombre} — pacientes por día y por ruta</h3>
        <span className="FP-suave">
          Cada color de la barra es una RUTA atendida ese día.
          {' '}{tope > 0 ? `Tope: ${tope} pacientes/día (la barra que lo cruza queda por encima de la línea roja).` : 'Sin tope definido para este CEDI.'}
          {' '}· clic en una barra para ver los pacientes de ese día
        </span>

        <div className="FPL-graficoGrande">
          <ResponsiveContainer width="100%" height={340}>
            <BarChart data={datos} margin={{ top: 12, right: 12, left: -8, bottom: 4 }}
              onClick={(e: any) => {
                const f = e?.activePayload?.[0]?.payload?.fecha;
                if (f) clicBarra(f);
              }}>
              <XAxis dataKey="dia" tick={{ fontSize: 11 }} />
              <CartesianGrid stroke="#e2e6ea" strokeDasharray="3 3" vertical={false} />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} domain={[0, techo]} ticks={ticks} />
              <Tooltip
                cursor={{ fill: 'rgba(30,110,99,0.08)' }}
                content={<RutasTooltip rutas={rutas} colorDe={colorDe} cediNombre={cediNombre} />}
              />
              {rutas.length <= 14 && (
                <Legend wrapperStyle={{ fontSize: 11 }} iconSize={10} />
              )}
              {rutas.map(ruta => (
                <Bar key={ruta} dataKey={ruta} stackId="rutas" fill={colorDe(ruta)} cursor="pointer">
                  {datos.map(d => (
                    <Cell key={d.fecha}
                      className={diaSel === d.fecha ? 'FPL-barra--resaltada' : undefined} />
                  ))}
                </Bar>
              ))}
              {tope > 0 && (
                <ReferenceLine y={tope} stroke="#d9534f" strokeDasharray="6 4"
                  label={{ value: `tope ${tope}`, position: 'insideTopRight', fontSize: 11, fill: '#d9534f' }} />
              )}
            </BarChart>
          </ResponsiveContainer>
        </div>

        {diaSel && (
          <div className="FPL-detalleDia">
            <h4>
              {format(parseISO(diaSel), "EEEE d 'de' MMMM 'de' yyyy", { locale: es })}
              {' '}· {pacientesDia.length} paciente{pacientesDia.length === 1 ? '' : 's'}
              {' '}· {new Set(pacientesDia.map(p => p.ruta || 'SIN RUTA')).size} ruta{new Set(pacientesDia.map(p => p.ruta || 'SIN RUTA')).size === 1 ? '' : 's'}
            </h4>
            <div className="FP-tablaWrap">
              <table className="FP-tabla">
                <thead><tr><th>Cédula</th><th>Nombre</th><th>Ruta</th><th>Estado</th></tr></thead>
                <tbody>
                  {pacientesDia.map(p => (
                    <tr key={p.id}>
                      <td className="FP-tdCedula">{p.cedula}</td>
                      <td>{p.nombre || <span className="FP-suave">—</span>}</td>
                      <td><span className={`FP-chip FPL-chip--ruta-${hashRuta(p.ruta)}`}>{p.ruta || '—'}</span></td>
                      <td><span className="FP-chip">{p.estado}</span></td>
                    </tr>
                  ))}
                  {pacientesDia.length === 0 && (
                    <tr><td colSpan={4} className="FP-suave">Sin pacientes de {cediNombre} ese día.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        <div className="FP-modalPie">
          <button className="FP-btn" onClick={alCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

export default ModalGraficoCedi;
