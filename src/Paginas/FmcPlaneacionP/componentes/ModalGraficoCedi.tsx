'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalGraficoCedi.tsx
//
// Ampliación del gráfico de un CEDI (patrón FP-overlay): BarChart grande
// APILADO POR RUTA con la línea del tope y leyenda. FILTRO DE RUTA (2026-12-17,
// pedido del usuario): elegir una ruta deja el gráfico solo con sus barras.
// Al hacer clic en una barra se expande abajo el MISMO panel del día ampliado
// (PanelDia): rutas/ciudades arrastrables a la izquierda + calendario del mes
// a la derecha como zona de soltar.

import { useMemo, useState } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import type { DiaTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import { construirDatosRutas, escalaCincuenta, RutasTooltip, tickDias } from './graficoRutas';
import { nombreCedi } from './cedis';
import PanelDia from './PanelDia';
import type { ArrastreOrigen } from './TableroCalendario';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  cedi: string;
  tablero: TableroPlaneacion;
  tope: number;
  moviendo: boolean;
  soloLectura?: boolean;
  fechaResaltada?: string | null;
  onClicDia: (fecha: string) => void;
  onSoltar: (dia: DiaTablero, origen: ArrastreOrigen) => void;
  alCerrar: () => void;
};

const ModalGraficoCedi: React.FC<Props> = ({
  cedi, tablero, tope, moviendo, soloLectura = false, fechaResaltada, onClicDia, onSoltar, alCerrar,
}) => {
  const dias = tablero.dias;
  const { datos, rutas, colorDe } = useMemo(() => construirDatosRutas(dias, cedi), [dias, cedi]);
  const [diaSel, setDiaSel] = useState<string | null>(fechaResaltada || null);
  const [rutaFiltro, setRutaFiltro] = useState('');

  const clicBarra = (fecha: string) => {
    setDiaSel(fecha === diaSel ? null : fecha);
    onClicDia(fecha);
  };

  const rutasVisibles = rutaFiltro ? [rutaFiltro] : rutas;
  const max = Math.max(
    tope,
    ...datos.map(d => (rutaFiltro ? Number(d[rutaFiltro] || 0) : d.total)),
    1,
  );
  const { techo, ticks } = escalaCincuenta(max);
  const cediNombre = nombreCedi(cedi);

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(); }}>
      <div className="FP-modal FPL-modalGrafico">
        <h3>📊 {cediNombre} — pacientes por día y por ruta</h3>
        <span className="FP-suave">
          Cada color de la barra es una RUTA atendida ese día.
          {' '}{tope > 0 ? `Tope: ${tope} pacientes/día (la barra que lo cruza queda por encima de la línea roja).` : 'Sin tope definido para este CEDI.'}
          {' '}· los días en <b style={{ color: '#d9534f' }}>rojo</b> del eje son domingo/festivo (no despachables)
          {' '}· clic en una barra abre ese día con sus rutas para arrastrar
        </span>

        {/* Filtro de ruta: deja el gráfico solo con la elegida (o todas). */}
        <div className="FPL-filtroRutaGrafico">
          <label>Ruta</label>
          <select className="FP-select" value={rutaFiltro} onChange={e => setRutaFiltro(e.target.value)}>
            <option value="">TODAS LAS RUTAS</option>
            {rutas.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
          {rutaFiltro && (
            <span className="FP-chip FPL-chip--ruta-filtro" style={{ borderColor: colorDe(rutaFiltro), color: colorDe(rutaFiltro) }}>
              {rutaFiltro}
            </span>
          )}
        </div>

        <div className="FPL-graficoGrande">
          <ResponsiveContainer width="100%" height={340}>
            <BarChart data={datos} margin={{ top: 12, right: 12, left: -8, bottom: 8 }}
              onClick={(e: any) => {
                const f = e?.activePayload?.[0]?.payload?.fecha;
                if (f) clicBarra(f);
              }}>
              <XAxis dataKey="dia" tick={tickDias(datos, 11)} />
              <CartesianGrid stroke="#e2e6ea" strokeDasharray="3 3" vertical={false} />
              <YAxis tick={{ fontSize: 11 }} allowDecimals={false} domain={[0, techo]} ticks={ticks} />
              <Tooltip
                cursor={{ fill: 'rgba(30,110,99,0.08)' }}
                content={<RutasTooltip rutas={rutasVisibles} colorDe={colorDe} cediNombre={cediNombre} />}
              />
              {!rutaFiltro && rutas.length <= 14 && (
                <Legend wrapperStyle={{ fontSize: 11 }} iconSize={10} />
              )}
              {rutasVisibles.map(ruta => (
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

        {/* Día elegido (clic en una barra): el MISMO panel del día ampliado —
            rutas/ciudades arrastrables + calendario para soltar. */}
        {diaSel && (
          <>
            <h4 className="FPL-tituloDiaElegido">Día elegido — arrastre sus grupos a otro día</h4>
            <PanelDia
              tablero={tablero}
              fecha={diaSel}
              moviendo={moviendo}
              soloLectura={soloLectura}
              onSoltar={onSoltar}
            />
          </>
        )}

        <div className="FP-modalPie">
          <button className="FP-btn" onClick={alCerrar}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

export default ModalGraficoCedi;
