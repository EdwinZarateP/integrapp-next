'use client';
// src/Componentes/FmcPlanificarDivipola/index.tsx
//
// (2026-12-14) Modal de planificación POR ZONA del módulo FMC: eliges una
// divipola del catálogo, le agregas las fechas del trimestre y se aplican a
// TODOS los pacientes activos de esa zona (una divipola puede visitarse varias
// veces al mes — simplemente agrega varias fechas). Las fechas que un paciente
// ya tiene no se tocan. Solo equipo Integra. Reutiliza los estilos FP-*.
import { useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import { FaPlus, FaTrash, FaSearch } from 'react-icons/fa';
import { listarDivipolasFmc, planificarDivipolaFmc } from '@/Funciones/ApiPedidos/apiFmc';
import type { DivipolaFmc } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import '@/Paginas/FmcPacientesP/estilos.css';

type Props = {
  abierta: boolean;
  /** Divipola precargada (botón por fila del catálogo) — editable igualmente. */
  divipolaInicial?: string;
  alCerrar: (refrescar?: boolean) => void;
};

const FmcPlanificarDivipola: React.FC<Props> = ({ abierta, divipolaInicial = '', alCerrar }) => {
  const [q, setQ] = useState('');
  const [opciones, setOpciones] = useState<DivipolaFmc[]>([]);
  const [seleccionada, setSeleccionada] = useState<DivipolaFmc | null>(null);
  const [fechas, setFechas] = useState<string[]>([]);
  const [nuevaFecha, setNuevaFecha] = useState('');
  const [nota, setNota] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!abierta) return;
    setFechas([]); setNuevaFecha(''); setNota(''); setSeleccionada(null);
    setQ(divipolaInicial);
    if (divipolaInicial) buscar(divipolaInicial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierta, divipolaInicial]);

  const buscar = async (texto: string) => {
    if (!texto.trim()) { setOpciones([]); return; }
    setBuscando(true);
    try {
      const res = await listarDivipolasFmc(texto.trim(), 0, 20);
      setOpciones(res.items);
    } catch { /* best-effort */ } finally { setBuscando(false); }
  };

  const agregarFecha = () => {
    if (!nuevaFecha || fechas.includes(nuevaFecha)) return;
    setFechas(f => [...f, nuevaFecha].sort());
    setNuevaFecha('');
  };

  const aplicar = async () => {
    if (!seleccionada || fechas.length === 0) {
      Swal.fire('Faltan datos', 'Seleccione una divipola y agregue al menos una fecha.', 'warning');
      return;
    }
    setGuardando(true);
    try {
      const res = await planificarDivipolaFmc({ divipola: seleccionada.divipola, fechas, nota });
      trackAccion('fmc_planificar_divipola', { divipola: seleccionada.divipola, fechas: fechas.length });
      await Swal.fire({
        title: 'Zona programada',
        html: `<div class="FP-swalResumen">${res.mensaje}<br><br>
               📅 Fechas: <b>${res.fechas.map(f => f.slice(0, 10).split('-').reverse().join('/')).join(' · ')}</b></div>`,
        icon: 'success',
      });
      alCerrar(true);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error planificando la zona', 'error');
    } finally {
      setGuardando(false);
    }
  };

  if (!abierta) return null;

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(false); }}>
      <div className="FP-modal">
        <h3>🗺️ Planificar entregas por divipola</h3>
        <p className="FP-modalHint">
          Las fechas se aplican a TODOS los pacientes activos de la divipola seleccionada.
          Puede agregar varias fechas del mismo mes (visitas múltiples). Las que un paciente
          ya tenga no se tocan.
        </p>

        {/* Búsqueda de divipola */}
        <div className="FP-formFecha">
          <input
            className="FP-input FP-input--q"
            placeholder="Buscar divipola, municipio o ruta…"
            value={q}
            onChange={e => { setQ(e.target.value); setSeleccionada(null); }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); buscar(q); } }} />
          <button className="FP-btn" onClick={() => buscar(q)}><FaSearch /> Buscar</button>
        </div>

        {buscando && <div className="FP-suave" style={{ marginTop: 8 }}>Buscando…</div>}
        {opciones.length > 0 && (
          <div className="FP-tablaWrap" style={{ marginTop: 8, maxHeight: 200 }}>
            <table className="FP-tabla FP-tabla--prog">
              <thead><tr><th></th><th>Divipola</th><th>Municipio</th><th>Ruta</th><th>CEDI</th></tr></thead>
              <tbody>
                {opciones.map(d => (
                  <tr key={d.divipola} className={seleccionada?.divipola === d.divipola ? 'FP-fila--sel' : ''}
                      onClick={() => setSeleccionada(d)} style={{ cursor: 'pointer' }}>
                    <td><input type="radio" checked={seleccionada?.divipola === d.divipola} readOnly /></td>
                    <td className="FP-tdCedula">{d.divipola}</td>
                    <td>{d.municipio || '—'}</td>
                    <td>{d.ruta || '—'}</td>
                    <td>{d.cedi || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {seleccionada && (
          <p className="FP-modalHint">
            Zona: <b>{seleccionada.municipio || seleccionada.divipola}</b>
            {seleccionada.ruta ? ` · ruta ${seleccionada.ruta}` : ''}
            {seleccionada.cedi ? ` · ${seleccionada.cedi}` : ''}
          </p>
        )}

        {/* Fechas */}
        <div className="FP-formFecha">
          <input type="date" className="FP-input" value={nuevaFecha}
            min={new Date().toISOString().slice(0, 10)}
            onChange={e => setNuevaFecha(e.target.value)} />
          <button className="FP-btn FP-btn--primario" onClick={agregarFecha} disabled={!nuevaFecha}>
            <FaPlus /> Agregar fecha
          </button>
        </div>
        {fechas.length > 0 && (
          <div style={{ marginTop: 8 }}>
            {fechas.map(f => (
              <span key={f} className="FP-chip FP-chip--primera" style={{ marginBottom: 4 }}>
                {f.split('-').reverse().join('/')}
                <button className="FP-chipX" onClick={() => setFechas(xs => xs.filter(x => x !== f))}>
                  <FaTrash />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="FP-formFecha">
          <input className="FP-input FP-input--nota" placeholder="Nota para todas las entregas (opcional)"
            value={nota} onChange={e => setNota(e.target.value)} />
        </div>

        <div className="FP-modalPie">
          <button className="FP-btn" onClick={() => alCerrar(false)}>Cancelar</button>
          <button className="FP-btn FP-btn--primario" onClick={aplicar} disabled={guardando}>
            {guardando ? 'Aplicando…' : `Aplicar a la zona${seleccionada ? ` (${seleccionada.divipola})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
};

export default FmcPlanificarDivipola;
