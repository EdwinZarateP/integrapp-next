import dynamic from 'next/dynamic';
// (2026-12-15) Planeación de Entregas FMC — tablero mensual por CEDI con drag
// & drop de pacientes entre días (hub /Modulos → PROGRAMACIÓN → FMC). Solo
// equipo Integra: el CLIENTE_FMC no pasa por /Modulos.
const FmcPlaneacionP = dynamic(() => import('@/Paginas/FmcPlaneacionP'), { ssr: false });
export default function Page() { return <FmcPlaneacionP />; }
