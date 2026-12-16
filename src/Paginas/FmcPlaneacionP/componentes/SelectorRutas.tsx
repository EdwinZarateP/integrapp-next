'use client';
// src/Paginas/FmcPlaneacionP/componentes/SelectorRutas.tsx
//
// Filtro multi-selección de RUTAS del alcance actual (si el filtro CEDI es
// FUNZA, aquí solo aparecen las rutas de FUNZA). Dropdown con búsqueda y
// checkboxes (estilo Power BI de IndicadoresTransporte); vacío = todas.

import { useEffect, useRef, useState } from 'react';
import { FaRoute, FaSearch } from 'react-icons/fa';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  rutas: string[];                 // disponibles según el CEDI filtrado
  seleccionadas: string[];         // vacío = TODAS
  alCambiar: (rutas: string[]) => void;
};

const SelectorRutas: React.FC<Props> = ({ rutas, seleccionadas, alCambiar }) => {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  // Clic fuera → cierra (patrón NavMedicalCare).
  useEffect(() => {
    if (!abierto) return;
    const cerrar = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setAbierto(false);
    };
    document.addEventListener('mousedown', cerrar);
    return () => document.removeEventListener('mousedown', cerrar);
  }, [abierto]);

  const visibles = rutas.filter(r => r.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (ruta: string) => {
    alCambiar(seleccionadas.includes(ruta)
      ? seleccionadas.filter(r => r !== ruta)
      : [...seleccionadas, ruta]);
  };

  return (
    <div className="FPL-selRutas" ref={ref}>
      <button type="button" className="FP-select FPL-selRutasBtn" onClick={() => setAbierto(a => !a)}
        title="Filtrar por rutas del alcance CEDI actual">
        <FaRoute /> {seleccionadas.length === 0
          ? 'TODAS LAS RUTAS'
          : seleccionadas.length === 1
            ? seleccionadas[0]
            : `${seleccionadas.length} rutas`}
        <span className="FPL-selRutasFlecha">▾</span>
      </button>
      {abierto && (
        <div className="FPL-selRutasPanel">
          <div className="FPL-selRutasBuscar">
            <FaSearch />
            <input autoFocus placeholder="Buscar ruta…" value={q} onChange={e => setQ(e.target.value)} />
            {q && <button type="button" onClick={() => setQ('')}>✕</button>}
          </div>
          <div className="FPL-selRutasLista">
            {visibles.map(r => (
              <label key={r} className="FPL-selRutasOpcion">
                <input type="checkbox" checked={seleccionadas.includes(r)} onChange={() => toggle(r)} />
                <span>{r}</span>
              </label>
            ))}
            {visibles.length === 0 && <span className="FP-suave FPL-selRutasVacio">Sin rutas que coincidan.</span>}
          </div>
          <div className="FPL-selRutasPie">
            <button type="button" onClick={() => alCambiar([])}>Todas</button>
            <span className="FP-suave">{seleccionadas.length}/{rutas.length} elegidas</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default SelectorRutas;
