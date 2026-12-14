import dynamic from 'next/dynamic';
// Equipo Integra (hub /Modulos → Otros Clientes → Pacientes FMC y Entregas).
const FmcPacientesP = dynamic(() => import('@/Paginas/FmcPacientesP'), { ssr: false });
export default function Page() { return <FmcPacientesP />; }
