'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalTopes.tsx
//
// Topes de pacientes por día y por CEDI (advertencia, NO bloqueo: pintan de
// rojo los contadores y avisan al arrastrar). 0 = sin tope.

import { useEffect, useState } from 'react';
import Swal from 'sweetalert2';
import { FaSave } from 'react-icons/fa';
import { obtenerTopesPlaneacion, guardarTopePlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import type { TopeCedi } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import { nombreCedi } from './cedis';
import '../../FmcPacientesP/estilos.css';
import '../estilos.css';

type Props = {
  abierto: boolean;
  cedis: string[];
  alCerrar: (cambio?: boolean) => void;
};

const ModalTopes: React.FC<Props> = ({ abierto, cedis, alCerrar }) => {
  const [items, setItems] = useState<TopeCedi[]>([]);
  const [cedi, setCedi] = useState('');
  const [tope, setTope] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [cambio, setCambio] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    setCedi('');
    setTope('');
    setCambio(false);
    obtenerTopesPlaneacion()
      .then(res => setItems(res.items))
      .catch(() => Swal.fire('Error', 'Error consultando los topes', 'error'));
  }, [abierto]);

  if (!abierto) return null;

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = cedi.trim().toUpperCase();
    const n = Number(tope);
    if (!c) { Swal.fire('Campo requerido', 'Escriba el CEDI.', 'warning'); return; }
    if (!Number.isInteger(n) || n < 0) {
      Swal.fire('Tope inválido', 'El tope debe ser un entero ≥ 0 (0 = sin tope).', 'warning');
      return;
    }
    setGuardando(true);
    try {
      await guardarTopePlaneacion({ cedi: c, tope: n });
      trackAccion('fmc_planeacion_tope', { cedi: c, tope: n });
      const res = await obtenerTopesPlaneacion();
      setItems(res.items);
      setCedi(''); setTope('');
      setCambio(true);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error guardando el tope', 'error');
    } finally {
      setGuardando(false);
    }
  };

  return (
    <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) alCerrar(cambio); }}>
      <div className="FP-modal FPL-modalTopes">
        <h3>🎚️ Topes de pacientes por día y CEDI</h3>
        <span className="FP-suave">
          El tope NO bloquea: pinta de rojo los días que lo superan y avisa al soltar un paciente.
          Use 0 para quitar el tope de un CEDI.
        </span>

        <form className="FPL-formTope" onSubmit={guardar}>
          <input className="FP-input" list="FPL-cedis" placeholder="CEDI (ej: BOGOTA)"
            value={cedi} onChange={e => setCedi(e.target.value)} />
          <datalist id="FPL-cedis">
            {[...new Set([...cedis, ...items.map(i => i.cedi)])].map(c => <option key={c} value={c} />)}
          </datalist>
          <input className="FP-input" type="number" min={0} placeholder="Tope (0 = sin tope)"
            value={tope} onChange={e => setTope(e.target.value)} />
          <button type="submit" className="FP-btn FP-btn--primario" disabled={guardando}>
            <FaSave /> Guardar tope
          </button>
        </form>

        <div className="FP-tablaWrap">
          <table className="FP-tabla">
            <thead><tr><th>CEDI</th><th>Tope</th><th>Actualizado por</th><th>Fecha</th></tr></thead>
            <tbody>
              {items.map(t => (
                <tr key={t.cedi}>
                  <td><b>{nombreCedi(t.cedi)}</b></td>
                  <td><span className="FP-chip">{t.tope === 0 ? 'sin tope' : t.tope}</span></td>
                  <td>{t.actualizado_por || '—'}</td>
                  <td className="FP-tdFecha">{(t.actualizado_en || '').slice(0, 16).replace('T', ' ')}</td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr><td colSpan={4} className="FP-suave">Sin topes definidos todavía.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="FP-modalPie">
          <button className="FP-btn" onClick={() => alCerrar(cambio)}>Cerrar</button>
        </div>
      </div>
    </div>
  );
};

export default ModalTopes;
