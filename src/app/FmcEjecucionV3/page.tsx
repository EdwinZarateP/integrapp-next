import dynamic from 'next/dynamic';
// (2026-12-28) Ejecución V3 — pedidos V3 (espejo PostgreSQL de la colección
// Mongo `v3`) comparados contra la planeación de entregas FMC por ruta: en
// ruta / fuera de ruta lógica (Δ días) / sin ruta mapeada / sin planeación
// (hub /Modulos → PROGRAMACIÓN → FMC). Solo equipo Integra.
const FmcEjecucionV3P = dynamic(() => import('@/Paginas/FmcEjecucionV3P'), { ssr: false });
export default function Page() { return <FmcEjecucionV3P />; }
