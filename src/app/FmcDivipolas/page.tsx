import dynamic from 'next/dynamic';
// Catálogo de divipolas → ruta (solo equipo Integra). Ruta: /FmcDivipolas.
const FmcDivipolasP = dynamic(() => import('@/Paginas/FmcDivipolasP'), { ssr: false });
export default function Page() { return <FmcDivipolasP />; }
