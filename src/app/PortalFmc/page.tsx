import dynamic from 'next/dynamic';
// Micro-portal del cliente FMC: el login aterriza aquí con perfil CLIENTE_FMC.
// Programación de entregas en solo lectura; CRUD de pacientes permitido.
const FmcPacientesP = dynamic(() => import('@/Paginas/FmcPacientesP'), { ssr: false });
export default function Page() { return <FmcPacientesP modoExterno />; }
