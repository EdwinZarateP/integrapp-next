'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalDiaAmpliado.tsx
//
// (2026-12-16) Día AMPLIADO (doble clic en un día del tablero): chrome del
// modal alrededor del PanelDia compartido (2026-12-17) — rutas y ciudades
// arrastrables a la izquierda, calendario del mes a la derecha como zona de
// soltar; la página pregunta cuántos pacientes mover.

import type { DiaTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import type { ArrastreOrigen } from './TableroCalendario';
import PanelDia from './PanelDia';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  tablero: TableroPlaneacion;
  fecha: string;
  moviendo: boolean;
  /** Visualizadores (OPERATIVO/CONTROL): chips sin drag ni drop. */
  soloLectura?: boolean;
  alCerrar: () => void;
  onSoltar: (dia: DiaTablero, origen: ArrastreOrigen) => void;
};

const ModalDiaAmpliado: React.FC<Props> = ({ tablero, fecha, moviendo, soloLectura = false, alCerrar, onSoltar }) => (
  <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(); }}>
    <div className="FP-modal FPL-modalDia">
      <PanelDia
        tablero={tablero}
        fecha={fecha}
        moviendo={moviendo}
        soloLectura={soloLectura}
        onSoltar={onSoltar}
      />
      <div className="FP-modalPie">
        <button className="FP-btn" onClick={alCerrar}>Cerrar</button>
      </div>
    </div>
  </div>
);

export default ModalDiaAmpliado;
