import { useMemo, useState, useRef } from 'react';
import {
  Pencil,
  Trash2,
  Upload,
  Download,
  X,
  Trash,
  Layers,
  Users,
  PackageCheck,
  Percent,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';

function splitCsvLine(line: string, delimiter: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function MetricsCards({ data, softwares, onEditSoftware, onRefresh }: any) {
  const [showImport, setShowImport] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<'idle' | 'parsing' | 'importing' | 'success' | 'error' | 'deleting'>('idle');
  const [logs, setLogs] = useState<string[]>([]);
  const [adicionados, setAdicionados] = useState<any[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const stats = useMemo(() => {
    const contratados = (softwares || []).filter((s: any) => Number(s.qtd_contratada) > 0);
    const totalGeral = contratados.reduce((a: any, b: any) => a + (Number(b.qtd_contratada) || 0), 0);

    const poolId = (softwares || []).find((s: any) => s.nome?.toLowerCase().includes('pool single'))?.id;
    const nomesPool = ['photoshop', 'indesign', 'premiere', 'illustrator', 'lightroom', 'audition', ' xd', 'adobe xd'];
    const idsPoolAvulso = new Set(
      (softwares || [])
        .filter((s: any) => !Number(s.qtd_contratada) && nomesPool.some((n) => s.nome?.toLowerCase().includes(n)))
        .map((s: any) => s.id)
    );

    const usoPorSoftware = new Map<string, number>();
    (data || []).forEach((u: any) => {
      (u.softwares || []).forEach((s: any) => {
        if (!s?.id) return;
        usoPorSoftware.set(s.id, (usoPorSoftware.get(s.id) || 0) + 1);
      });
    });

    const poolVirtual = Array.from(usoPorSoftware.entries())
      .filter(([id]) => idsPoolAvulso.has(id))
      .reduce((acc, [, c]) => acc + c, 0);

    const detalhe = contratados
      .map((b: any) => {
        let usado = usoPorSoftware.get(b.id) || 0;
        if (b.id === poolId) usado = poolVirtual;
        const total = Number(b.qtd_contratada) || 0;
        const livre = total - usado;
        const perc = total ? (usado / total) * 100 : 0;
        return { ...b, usado, livre, perc };
      })
      .sort((a: any, b: any) => b.perc - a.perc);

    const emUso = detalhe.reduce((a: any, c: any) => a + c.usado, 0);
    const livres = totalGeral - emUso;
    const taxa = totalGeral ? Math.round((emUso / totalGeral) * 100) : 0;

    return { totalGeral, emUso, livres, taxa, detalhe, usoPorSoftware, poolVirtual };
  }, [data, softwares]);

  async function handleDelete(id: string) {
    if (!confirm('Excluir este software?')) return;
    await supabase.from('usuario_softwares').delete().eq('software_id', id);
    await supabase.from('softwares').delete().eq('id', id);
    onRefresh?.();
  }

  async function handleDeleteAll() {
    if (!confirm(`Apagar TODOS os ${data?.length || 0} usuários?`)) return;
    if (prompt('Digite EXCLUIR') !== 'EXCLUIR') return;
    setShowImport(true);
    setStatus('deleting');
    setProgress(10);
    setLogs([`Apagando ${data?.length || 0}...`]);
    await supabase.from('usuario_softwares').delete().neq('usuario_id', '00000000-0000-0000-0000-000000000000');
    await supabase.from('usuarios').delete().neq('id', '00000000-0000-0000-0000-000000000000');
    setProgress(100);
    setStatus('success');
    onRefresh?.();
    setTimeout(() => setShowImport(false), 800);
  }

  function handleDownloadModelo() {
    const modelo = `Email;NomeCompleto;Setor;Cargo;Status;Softwares\nusuario@senado.leg.br;Nome Completo;SECOM;Analista;ativo;Acrobat Pro DC (202)\n`;
    const blob = new Blob(['\uFEFF' + modelo], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo_import.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setShowImport(true);
    setStatus('parsing');
    setProgress(5);
    setLogs([`Lendo arquivo: ${file.name}`]);

    try {
      const rawText = await file.text();
      const text = rawText.replace(/^\uFEFF/, '');
      const lines = text.split(/\r?\n/).filter((l) => l.trim());

      if (lines.length <= 1) {
        throw new Error('O arquivo CSV está vazio ou contém apenas o cabeçalho.');
      }

      const totalRegistrosArquivo = lines.length - 1;
      const delimiter = lines[0].includes(';') ? ';' : ',';
      const header = splitCsvLine(lines[0], delimiter).map((h) => h.replace(/^"|"$/g, '').trim());
      const headerLower = header.map((h) => h.toLowerCase());

      const idxEmail = headerLower.indexOf('email');
      const idxNome = headerLower.indexOf('nomecompleto');
      const idxSetor = headerLower.indexOf('setor') !== -1 ? headerLower.indexOf('setor') : headerLower.indexOf('departamento');
      const idxCargo = headerLower.indexOf('cargo');
      const idxStatus = headerLower.indexOf('status');
      const idxSoftwares =
        headerLower.indexOf('softwares') !== -1
          ? headerLower.indexOf('softwares')
          : headerLower.indexOf('tipo de produto') !== -1
            ? headerLower.indexOf('tipo de produto')
            : headerLower.indexOf('produto');

      if (idxEmail === -1 || idxNome === -1) {
        throw new Error('Cabeçalho inválido. As colunas "Email" e "NomeCompleto" são obrigatórias.');
      }

      const novosMap = new Map<string, any>();

      for (let i = 1; i < lines.length; i++) {
        const cols = splitCsvLine(lines[i], delimiter).map((c) => c.replace(/^"|"$/g, '').trim());
        const emailRaw = cols[idxEmail] || '';
        const emailLow = emailRaw.toLowerCase();

        if (!emailLow || !emailLow.includes('@')) continue;

        const login = emailLow.split('@')[0].toLowerCase().trim();
        if (!login) continue;

        const setorVal = idxSetor !== -1 ? cols[idxSetor] || '' : '';
        const cargoVal = idxCargo !== -1 ? cols[idxCargo] || '' : '';
        const statusVal = idxStatus !== -1 ? cols[idxStatus] || 'ativo' : 'ativo';
        const softVal = idxSoftwares !== -1 ? cols[idxSoftwares] || '' : '';

        if (novosMap.has(login)) {
          const regExistente = novosMap.get(login);
          const atuais = String(regExistente.Softwares || '')
            .split('|')
            .map((t: string) => t.trim());
          const novos = String(softVal)
            .split('|')
            .map((t: string) => t.trim());
          regExistente.Softwares = Array.from(new Set([...atuais, ...novos])).filter(Boolean).join(' | ');
        } else {
          novosMap.set(login, {
            NomeCompleto: cols[idxNome] || 'Desconhecido',
            Email: emailLow,
            Setor: setorVal,
            Cargo: cargoVal,
            Status: statusVal || 'ativo',
            Softwares: softVal,
            login,
          });
        }
      }

      const listaNovos = Array.from(novosMap.values());
      setProgress(25);
      setLogs((prev) => [
        ...prev,
        `Total no arquivo: ${totalRegistrosArquivo} registros.`,
        `Registros únicos consolidados para importar: ${listaNovos.length}.`,
      ]);

      if (listaNovos.length === 0) {
        setProgress(100);
        setStatus('success');
        setLogs((prev) => [...prev, 'Nenhum registro válido encontrado.']);
        return;
      }

      setStatus('importing');
      setLogs((prev) => [...prev, 'Enviando usuários em lotes via RPC import_usuarios_argus...']);

      // Obtém e-mail do usuário logado (se houver sessão Supabase Auth), senão fallback para ator autorizado
      const { data: sessionData } = await supabase.auth.getUser();
      const actorEmail = (
        sessionData?.user?.email ||
        localStorage.getItem('argus_user_email') ||
        'jose.redespcs@gmail.com'
      )
        .trim()
        .toLowerCase();

      const batchSize = 100;
      const totalBatches = Math.max(1, Math.ceil(listaNovos.length / batchSize));
      let totalImportados = 0;

      for (let i = 0; i < listaNovos.length; i += batchSize) {
        const lote = listaNovos.slice(i, i + batchSize).map((r) => ({
          NomeCompleto: r.NomeCompleto,
          Email: r.Email,
          Setor: r.Setor,
          Cargo: r.Cargo,
          Status: r.Status,
          Softwares: r.Softwares,
        }));

        const batchNum = Math.floor(i / batchSize) + 1;
        setLogs((prev) => [...prev, `Lote ${batchNum}/${totalBatches} (${lote.length} registros)...`]);

        const { data: rpcData, error: rpcError } = await supabase.rpc('import_usuarios_argus', {
          p_actor_email: actorEmail,
          p_rows: lote,
        });

        if (rpcError) {
          throw new Error(`Erro ao inserir usuários (RPC): ${JSON.stringify(rpcError)}`);
        }

        const countBatch =
          typeof (rpcData as { imported?: unknown } | null)?.imported === 'number'
            ? Number((rpcData as { imported: number }).imported)
            : lote.length;
        totalImportados += countBatch;

        setProgress(30 + Math.round(((i + lote.length) / listaNovos.length) * 60));
      }

      setAdicionados(listaNovos);
      setProgress(100);
      setStatus('success');
      setLogs((prev) => [
        ...prev,
        `✓ Importação concluída com sucesso! ${totalImportados} registros processados.`,
      ]);
      onRefresh?.();
    } catch (err: any) {
      console.error('Erro crítico na importação:', err);
      setStatus('error');
      setLogs((prev) => [...prev, `ERRO: ${err?.message || 'Falha desconhecida'}`]);
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  const getBarGradient = (perc: number) => {
    if (perc >= 100) return 'from-red-500 to-orange-400 shadow-[0_0_8px_rgba(239,68,68,0.6)]';
    if (perc >= 90) return 'from-amber-400 to-yellow-300 shadow-[0_0_8px_rgba(251,191,36,0.6)]';
    if (perc >= 70) return 'from-cyan-400 to-blue-400 shadow-[0_0_8px_rgba(34,211,238,0.5)]';
    return 'from-emerald-400 to-teal-300 shadow-[0_0_6px_rgba(52,211,153,0.5)]';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex items-center gap-2 bg-gradient-to-r from-[#D4AF37] to-[#F5D76E] text-black text-xs font-bold px-4 py-2 rounded-lg shadow-[0_0_12px_rgba(212,175,55,0.4)] hover:brightness-110 cursor-pointer"
          >
            <Upload className="w-4 h-4" /> Importar
          </button>
          <button
            type="button"
            onClick={handleDownloadModelo}
            className="flex items-center gap-2 bg-[#0a1930] border border-cyan-500/30 text-cyan-300 text-xs font-bold px-4 py-2 rounded-lg hover:border-cyan-400/60 hover:shadow-[0_0_10px_rgba(0,229,255,0.3)] cursor-pointer"
          >
            <Download className="w-4 h-4" /> Modelo
          </button>
          <input ref={fileRef} type="file" accept=".csv" className="hidden" onChange={handleFileChange} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[11px] text-[#7a9bb8] font-mono tracking-wide">
            {data?.length || 0} usuários • {stats.emUso} licenças em uso • Pool {stats.poolVirtual}/225
          </p>
          <button
            type="button"
            onClick={handleDeleteAll}
            className="flex items-center gap-2 bg-red-500/10 border border-red-500/30 text-red-300 text-xs font-bold px-3 py-2 rounded-lg hover:bg-red-500/20 cursor-pointer"
          >
            <Trash className="w-4 h-4" /> Apagar todos
          </button>
        </div>
      </div>

      {showImport && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4">
          <div className="bg-[#001E33] border border-cyan-500/20 rounded-xl w-full max-w-[550px] p-5 shadow-[0_0_30px_rgba(0,229,255,0.15)]">
            <div className="flex justify-between mb-4">
              <h3 className="text-white font-bold">
                {status === 'success' ? `Concluído +${adicionados.length}` : 'Importando...'}
              </h3>
              <button type="button" onClick={() => setShowImport(false)} className="cursor-pointer">
                <X className="w-5 h-5 text-white" />
              </button>
            </div>
            <div className="w-full bg-[#00121E] h-2 rounded-full overflow-hidden mb-3">
              <div
                className="h-2 rounded bg-gradient-to-r from-[#D4AF37] to-cyan-400 transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="bg-[#00121E] border border-white/5 rounded p-3 max-h-40 overflow-auto text-[11px] font-mono text-[#cbd5e1] space-y-1">
              {logs.map((l, i) => (
                <div key={i} className={l.startsWith('ERRO') ? 'text-rose-300' : ''}>
                  {l}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="relative overflow-hidden bg-gradient-to-br from-[#0d1f3a] to-[#021024] border border-amber-400/30 rounded-2xl p-5 shadow-[0_0_20px_rgba(212,175,55,0.15)]">
          <p className="text-[11px] tracking-widest text-amber-200/70 font-bold flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-300" /> TOTAL LICENÇAS
          </p>
          <p className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-[#FFD76E] to-[#D4AF37] mt-3">
            {stats.totalGeral}
          </p>
          <p className="text-[11px] text-[#7a9bb8] mt-1">Contratadas no sistema</p>
        </div>
        <div className="relative overflow-hidden bg-gradient-to-br from-[#0a1f3a] to-[#021a2e] border border-cyan-400/30 rounded-2xl p-5 shadow-[0_0_20px_rgba(0,229,255,0.15)]">
          <p className="text-[11px] tracking-widest text-cyan-200/70 font-bold flex items-center gap-2">
            <Users className="w-4 h-4 text-cyan-300" /> EM USO
          </p>
          <p className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 to-blue-400 mt-3">
            {stats.emUso}
          </p>
          <p className="text-[11px] text-[#7a9bb8] mt-1">{data?.length || 0} usuários ativos</p>
        </div>
        <div className="relative overflow-hidden bg-gradient-to-br from-[#0a2a1f] to-[#021a14] border border-emerald-400/30 rounded-2xl p-5 shadow-[0_0_20px_rgba(52,211,153,0.15)]">
          <p className="text-[11px] tracking-widest text-emerald-200/70 font-bold flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-emerald-300" /> DISPONÍVEIS
          </p>
          <p className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-emerald-300 to-teal-300 mt-3">
            {stats.livres}
          </p>
          <p className="text-[11px] text-[#7a9bb8] mt-1">Prontas para alocar</p>
        </div>
        <div className="relative overflow-hidden bg-gradient-to-br from-[#1f0a2e] to-[#160a24] border border-fuchsia-400/30 rounded-2xl p-5 shadow-[0_0_20px_rgba(232,121,249,0.15)]">
          <p className="text-[11px] tracking-widest text-fuchsia-200/70 font-bold flex items-center gap-2">
            <Percent className="w-4 h-4 text-fuchsia-300" /> TAXA DE USO
          </p>
          <p className="text-4xl font-black text-transparent bg-clip-text bg-gradient-to-r from-fuchsia-300 to-purple-400 mt-3">
            {stats.taxa}%
          </p>
          <p className="text-[11px] text-[#7a9bb8] mt-1">Utilização geral</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {stats.detalhe.map((b: any) => (
          <div
            key={b.id}
            className="group relative bg-gradient-to-br from-[#0b1e36]/90 to-[#050e1c] border border-white/10 rounded-xl p-4 hover:border-cyan-400/30 hover:shadow-[0_0_20px_rgba(0,229,255,0.12)] transition"
          >
            <div className="flex justify-between items-start">
              <div className="pr-12">
                <p className="text-[13px] font-bold text-white tracking-wide truncate">{b.nome}</p>
                <p className="text-[11px] text-[#6b8aa8] mt-0.5">{b.qtd_contratada} contratadas</p>
              </div>
              <div className="absolute top-3 right-3 flex gap-1">
                <button
                  type="button"
                  onClick={() => onEditSoftware?.(b)}
                  className="p-1.5 bg-[#0f243e] border border-white/10 rounded-md hover:border-amber-400/50 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5 text-amber-300" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(b.id)}
                  className="p-1.5 bg-[#0f243e] border border-white/10 rounded-md hover:border-red-400/50 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 text-red-300" />
                </button>
              </div>
            </div>
            <div className="flex justify-between items-end mt-4">
              <p className="text-white font-black text-[15px]">
                {b.usado} / {b.qtd_contratada}
              </p>
              <p
                className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                  b.livre < 0
                    ? 'bg-red-500/20 text-red-300 border border-red-500/30'
                    : b.livre === 0
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                      : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30'
                }`}
              >
                {b.livre < 0 ? `${Math.abs(b.livre)} em excesso` : b.livre === 0 ? 'Esgotado' : `${b.livre} livres`}
              </p>
            </div>
            <div className="w-full bg-[#021121] h-1.5 rounded-full mt-3 overflow-hidden border border-white/5">
              <div
                className={`h-1.5 rounded-full bg-gradient-to-r ${getBarGradient(b.perc)} transition-all duration-700`}
                style={{ width: `${Math.min(100, b.perc)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
