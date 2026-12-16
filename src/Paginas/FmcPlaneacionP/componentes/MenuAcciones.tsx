'use client';
// src/Paginas/FmcPlaneacionP/componentes/MenuAcciones.tsx
//
// Botón «Acciones» con menú desplegable (patrón SelectorRutas: cierre por
// clic fuera) — recoge los botones secundarios de la barra para dejar la
// pantalla limpia.

import { useEffect, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import { FaEllipsisH } from 'react-icons/fa';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

export type AccionMenu = {
  id: string;
  etiqueta: string;
  descripcion?: string;
  icono: IconType;
  onClick: () => void;
};

type Props = {
  acciones: AccionMenu[];
};

const MenuAcciones: React.FC<Props> = ({ acciones }) => {
  const [abierto, setAbierto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const cerrar = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, [abierto]);

  if (acciones.length === 0) return null;

  return (
    <div className="FPL-menuAcc" ref={ref}>
      <button type="button" className="FP-btn FPL-menuAccBtn" onClick={() => setAbierto(a => !a)}
        title="Más acciones de la planeación">
        <FaEllipsisH /> Acciones <span className="FPL-selRutasFlecha">▾</span>
      </button>
      {abierto && (
        <div className="FPL-menuAccPanel">
          {acciones.map(a => (
            <button key={a.id} type="button" className="FPL-menuAccItem"
              onClick={() => { setAbierto(false); a.onClick(); }}>
              <a.icono />
              <span>
                <b>{a.etiqueta}</b>
                {a.descripcion && <small>{a.descripcion}</small>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default MenuAcciones;
