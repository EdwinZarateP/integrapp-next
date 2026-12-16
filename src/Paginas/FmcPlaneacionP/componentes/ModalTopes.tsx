'use client';
// src/Paginas/FmcPlaneacionP/componentes/ModalTopes.tsx
//
// Topes de pacientes por día, CEDI y MES (2026-12-16: modificables cada mes).
// Cada mes hereda el tope GENERAL ('GEN') salvo que tenga uno propio que lo
// pise. Advertencia, NO bloqueo: pintan de rojo los contadores y avisan al
// arrastrar. 0 = sin tope.

import { useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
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
  mes: string;               // YYYY-MM del tablero que se está viendo
  cedis: string[];
  alCerrar: (cambio?: boolean) => void;
};

const ModalTopes: React.FC<Props> = ({ abierto, mes, cedis, alCerrar }) => {
  const [items, setItems] = useState<TopeCedi[]>([]);
  const [cedi, setCedi] = useState('');
  const [tope, setTope] = useState('');
  const [general, setGeneral] = useState(false);   // guardar como GEN (todos los meses)
  const [guardando, setGuardando] = useState(false);
  const [cambio, setCambio] = useState(false);

  useEffect(() => {
    if (!abierto || !mes) return;
    setCedi('');
    setTope('');
    setGeneral(false);
    setCambio(false);
    obtenerTopesPlaneacion(mes)
      .then(res => setItems(res.items))
      .catch(() => Swal.fire('Error', 'Error consultando los topes', 'error'));
  }, [abierto, mes]);

  if (!abierto) return null;

  const etiquetaMes = format(parseISO(`${mes}-01`), 'MMMM yyyy', { locale: es });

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
      await guardarTopePlaneacion({ cedi: c, tope: n, mes: general ? 'GEN' : mes });
      trackAccion('fmc_planeacion_tope', { cedi: c, tope: n, mes: general ? 'GEN' : mes });
      const res = await obtenerTopesPlaneacion(mes);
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
        <h3>🎚️ Topes de pacientes por día · {etiquetaMes}</h3>
        <span className="FP-suave">
          Cada mes hereda el tope <b>general</b> salvo que le fije uno propio (así puede ajustarlos
          mes a mes sin re-cargar todos). El tope NO bloquea: pinta de rojo los días que lo superan
          y avisa al soltar un paciente. Use 0 para quitar el tope de un CEDI.
        </span>

        <form className="FPL-formTope" onSubmit={guardar}>
          <input className="FP-input" list="FPL-cedis" placeholder="CEDI (ej: FUNZA o CO07)"
            value={cedi} onChange={e => setCedi(e.target.value)} />
          <datalist id="FPL-cedis">
            {[...new Set([...cedis, ...items.map(i => i.cedi)])].map(c => <option key={c} value={c} />)}
          </datalist>
          <input className="FP-input" type="number" min={0} placeholder="Tope (0 = sin tope)"
            value={tope} onChange={e => setTope(e.target.value)} />
          <label className="FPL-checkGeneral" title="El tope general aplica a todos los meses que no tengan uno propio">
            <input type="checkbox" checked={general} onChange={e => setGeneral(e.target.checked)} />
            General (todos los meses)
          </label>
          <button type="submit" className="FP-btn FP-btn--primario" disabled={guardando}>
            <FaSave /> Guardar tope
          </button>
        </form>

        <div className="FP-tablaWrap">
          <table className="FP-tabla">
            <thead><tr><th>CEDI</th><th>Tope vigente</th><th>Origen</th><th>Actualizado por</th><th>Fecha</th></tr></thead>
            <tbody>
              {items.map(t => (
                <tr key={t.cedi}>
                  <td><b>{nombreCedi(t.cedi)}</b></td>
                  <td><span className="FP-chip">{t.tope === 0 ? 'sin tope' : t.tope}</span></td>
                  <td>
                    {t.fuente === 'mes'
                      ? <span className="FP-chip FPL-chipTope--mes" title={`Propio de ${etiquetaMes}`}>propio de {etiquetaMes}</span>
                      : t.fuente === 'general'
                        ? <span className="FP-chip" title="Heredado del tope general — fije uno propio de este mes para pisarlo">general{t.tope_general != null ? ` (${t.tope_general})` : ''}</span>
                        : <span className="FP-chip">—</span>}
                  </td>
                  <td>{t.actualizado_por || '—'}</td>
                  <td className="FP-tdFecha">{(t.actualizado_en || '').slice(0, 16).replace('T', ' ')}</td>
                </tr>
              ))}
              {items.length === 0 && (
                <tr><td colSpan={5} className="FP-suave">Sin topes definidos todavía.</td></tr>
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
