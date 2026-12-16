import dynamic from 'next/dynamic';

// ssr:false por los gráficos de recharts (patrón de indicadores/costo-operacion).
const IndicadoresOtrosCostosP = dynamic(() => import('@/Paginas/IndicadoresOtrosCostosP/index'), { ssr: false });

export default function Page() {
  return <IndicadoresOtrosCostosP />;
}
