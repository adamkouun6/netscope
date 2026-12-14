import {useTranslator} from './language';
import { nodeCity, ids, nodes, endpoints, type NodeId } from '@/lib/nodes';

export function NodePicker({ value, change, disabled, hideLocal=false, monitor = false }: {
  value: NodeId; change: (id: NodeId) => void; disabled: boolean; monitor?: boolean; hideLocal?:boolean;
}) {
  const tr=useTranslator();
  const server = endpoints(value);
  return <>
    <div className="segment" role="group" aria-label={tr("Сервер вимірювання")}>
      {ids.filter(id => !(monitor||hideLocal) || id !== 'local').map(id =>
        <button key={id} disabled={disabled} aria-pressed={value === id} onClick={() => change(id)}>{tr(nodes[id])}</button>)}
    </div>
    <p className="muted" style={{marginBottom: 20}}>{server
      ? <>{tr("Пряме з’єднання з")} <strong>{tr(new URL(server.echo).hostname)}</strong> {tr("після запуску. Вузол бачить вашу IP-адресу.")}
        {tr(!monitor && !nodeCity(value) && value !== 'cloud' && ' Сервер підтверджує віддачу статусом HTTP без лічильника байтів.')}</>
      : tr('На localhost трафік залишається на комп’ютері. Для перевірки інтернету виберіть зовнішній сервер.')}</p>
  </>;
}
