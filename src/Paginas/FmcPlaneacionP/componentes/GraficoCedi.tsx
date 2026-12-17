'use client';
// src/Paginas/FmcPlaneacionP/componentes/GraficoCedi.tsx
//
// Mini-gráfico de barras de UN CEDI: pacientes por día, con la barra APILADA
// POR RUTA (un segmento por ruta) para ver de un golpe cuántas rutas se
// atienden cada día. La línea punteada es el tope. Clic en la barra resalta
// el día en el calendario; botón ⤢ abre el gráfico ampliado por modal.

import { useMemo } from 'react';
import {
  Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { FaExpand } from 'react-icons/fa';
import type { DiaTablero } from '@/Funciones/ApiPedidos/apiFmc';
import { construirDatosRutas, escalaCincuenta, RutasTooltip, tickDias } from './graficoRutas';
import { nombreCedi } from './cedis';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  cedi: string;
  dias: DiaTablero[];
  tope: number;
  fechaResaltada?: string | null;
  onExpandir: () => void;
  onClicDia: (fecha: string) => void;
};

const GraficoCedi: React.FC<Props> = ({ cedi, dias, tope, fechaResaltada, onExpandir, onClicDia }) => {
  const { datos, rutas, colorDe } = useMemo(() => construirDatosRutas(dias, cedi), [dias, cedi]);
  const total = datos.reduce((s, d) => s + d.total, 0);
  const max = Math.max(tope, ...datos.map(d => d.total), 1);
  const { techo, ticks } = escalaCincuenta(max);
  const cediNombre = nombreCedi(cedi);

  return (
    <div className="FPL-graficoCard">
      <div className="FPL-graficoHead">
        <b>{cediNombre}</b>
        <span className="FPL-graficoTotal" title="Entregas del mes en este CEDI">{total}</span>
        <span className="FPL-graficoRutas" title="Rutas distintas atendidas en el mes">{rutas.length} rutas</span>
        <button className="FPL-btnExpandir" title="Ampliar gráfico" onClick={onExpandir}><FaExpand /></button>
      </div>
      <div className="FPL-graficoCuerpo">
        <ResponsiveContainer width="100%" height={150}>
          <BarChart data={datos} margin={{ top: 6, right: 4, left: -22, bottom: 6 }}
            onClick={(e: any) => {
              const f = e?.activePayload?.[0]?.payload?.fecha;
              if (f) onClicDia(f);
            }}>
            <XAxis dataKey="dia" tick={tickDias(datos, 9)} interval={1} />
            <CartesianGrid stroke="#e2e6ea" strokeDasharray="3 3" vertical={false} />
            <YAxis tick={{ fontSize: 9 }} allowDecimals={false} domain={[0, techo]} ticks={ticks} />
            <Tooltip
              cursor={{ fill: 'rgba(30,110,99,0.08)' }}
              content={<RutasTooltip rutas={rutas} colorDe={colorDe} cediNombre={cediNombre} />}
            />
            {rutas.map(ruta => (
              <Bar key={ruta} dataKey={ruta} stackId="rutas" fill={colorDe(ruta)} cursor="pointer">
                {datos.map(d => (
                  <Cell key={d.fecha}
                    className={fechaResaltada === d.fecha ? 'FPL-barra--resaltada' : undefined} />
                ))}
              </Bar>
            ))}
            {tope > 0 && (
              <ReferenceLine y={tope} stroke="#d9534f" strokeDasharray="4 3"
                label={{ value: `tope ${tope}`, position: 'insideTopRight', fontSize: 9, fill: '#d9534f' }} />
            )}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
};

export default GraficoCedi;
