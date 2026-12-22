import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import {
  RefreshCw,
  Download,
  ShieldCheck,
  Upload,
  Users,
  Layers,
  Search,
  CheckCircle2,
  AlertTriangle,
  Database,
  Trash2,
  Pencil,
  X,
} from 'lucide-react';

type AdobeProdutoId =
  | 'aplicativo-individual-edicao-4'
  | 'todos-os-apps-edicao-4'
  | 'acrobat-pro-dc';

type AdobeLicenseItem = {
  id: AdobeProdutoId;
  nome: string;
  total: number;
  atribuidas: number;
  tag: string | null;
  org_id: string | null;
  updated_at: string;
};

type AdobeUserStatus = 'ativo' | 'pendente' | 'removido';

type AdobeUserLicenseItem = {
  id: string;
  email: string;
  nome: string;
  sobrenome: string;
  adobe_id: string;
  produto_id: AdobeProdutoId;
  produto_nome: string;
  status: AdobeUserStatus;
  source: 'console_sync' | 'csv_import' | 'manual';
  updated_at: string;
};

type DiffSummary = {
  novos: number;
  atualizados: number;
  ausentesAtivos: number;
  ignoradosSemProduto: number;
};

const PRODUTOS_ADOBE: Record<AdobeProdutoId, { nome: string; total: number; tag: string }> = {
  'aplicativo-individual-edicao-4': {
    nome: 'Aplicativo individual - Edição 4',
    total: 225,
    tag: 'API disponível',
  },
  'todos-os-apps-edicao-4': {
    nome: 'Todos os Apps - Edição 4',
    total: 202,
    tag: 'API disponível',
  },
  'acrobat-pro-dc': {
    nome: 'Acrobat Pro DC',
    total: 202,
    tag: 'API disponível',
  },
};

const DADOS_CONSOLE_ATUAL: AdobeLicenseItem[] = [
  {
    id: 'aplicativo-individual-edicao-4',
    nome: PRODUTOS_ADOBE['aplicativo-individual-edicao-4'].nome,
    total: 225,
    atribuidas: 182,
    tag: 'API disponível',
    org_id: '2DED2FE5...',
    updated_at: new Date().toISOString(),
  },
  {
    id: 'todos-os-apps-edicao-4',
    nome: PRODUTOS_ADOBE['todos-os-apps-edicao-4'].nome,
    total: 202,
    atribuidas: 200,
    tag: 'API disponível',
    org_id: '2DED2FE5...',
    updated_at: new Date().toISOString(),
  },
  {
    id: 'acrobat-pro-dc',
    nome: PRODUTOS_ADOBE['acrobat-pro-dc'].nome,
    total: 202,
    atribuidas: 192,
    tag: 'API disponível',
    org_id: '2DED2FE5...',
    updated_at: new Date().toISOString(),
  },
];

function mapProdutoRawToId(raw: string): AdobeProdutoId | null {
  const s = raw.toLowerCase().trim();
  if (!s || s.includes('custom font') || s.includes('fontes personalizadas')) {
    return null;
  }
  if (s.includes('all apps') || s.includes('todos os apps')) {
    return 'todos-os-apps-edicao-4';
  }
  if (s.includes('acrobat')) {
    return 'acrobat-pro-dc';
  }
  if (s.includes('single app') || s.includes('aplicativo individual')) {
    return 'aplicativo-individual-edicao-4';
  }
  return null;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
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
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseAdobeCsv(text: string): {
  items: AdobeUserLicenseItem[];
  ignoradosSemProduto: number;
} {
  const cleanText = text.replace(/^\uFEFF/, '');
  const lines = cleanText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return { items: [], ignoradosSemProduto: 0 };

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headers = splitCsvLine(lines[0], delimiter).map((h) => h.toLowerCase());

  const findIdx = (terms: string[]) =>
    headers.findIndex((h) => terms.some((t) => h.includes(t)));

  const idxEmail = findIdx(['email', 'e-mail']);
  const idxNome = findIdx(['nome']);
  const idxSobrenome = findIdx(['sobrenome', 'surname', 'last']);
  const idxId = findIdx(['^id$', 'id']);
  const idxProdutos = findIdx(['produtos corporativos', 'produtos', 'products']);

  const items: AdobeUserLicenseItem[] = [];
  let ignoradosSemProduto = 0;
  const now = new Date().toISOString();

  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i], delimiter);
    const email = (idxEmail >= 0 ? cols[idxEmail] : '').toLowerCase();
    if (!email || !email.includes('@')) continue;

    const nome = idxNome >= 0 ? cols[idxNome] : '';
    const sobrenome = idxSobrenome >= 0 ? cols[idxSobrenome] : '';
    const adobeId = idxId >= 0 ? cols[idxId] : '';
    const produtosRaw = idxProdutos >= 0 ? cols[idxProdutos] : '';

    if (!produtosRaw) {
      ignoradosSemProduto += 1;
      continue;
    }

    const partes = produtosRaw
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);

    let mappedCountForUser = 0;
    for (const rawProd of partes) {
      const produtoId = mapProdutoRawToId(rawProd);
      if (!produtoId) continue;
      mappedCountForUser += 1;
      items.push({
        id: `${email}::${produtoId}`,
        email,
        nome: nome || email.split('@')[0],
        sobrenome,
        adobe_id: adobeId,
        produto_id: produtoId,
        produto_nome: PRODUTOS_ADOBE[produtoId].nome,
        status: 'ativo',
        source: 'csv_import',
        updated_at: now,
      });
    }

    if (mappedCountForUser === 0) {
      ignoradosSemProduto += 1;
    }
  }

  // Deduplica por email + produto_id
  const uniqueMap = new Map<string, AdobeUserLicenseItem>();
  for (const item of items) {
    uniqueMap.set(item.id, item);
  }

  return {
    items: Array.from(uniqueMap.values()),
    ignoradosSemProduto,
  };
}

function escapeCsv(val: string | number): string {
  return `"${String(val ?? '').replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csv =
    '\uFEFF' +
    [headers.map(escapeCsv).join(';'), ...rows.map((r) => r.map(escapeCsv).join(';'))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdobeApps() {
  const { user } = useAuth();
  const actorEmail = (user?.email || 'sistema@senado.leg.br').toLowerCase();

  const [aba, setAba] = useState<'licencas' | 'usuarios'>('licencas');
  const [licencas, setLicencas] = useState<AdobeLicenseItem[]>(DADOS_CONSOLE_ATUAL);
  const [usuarios, setUsuarios] = useState<AdobeUserLicenseItem[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [savingDb, setSavingDb] = useState(false);
  const [diff, setDiff] = useState<DiffSummary | null>(null);
  const [pendingCsvImport, setPendingCsvImport] = useState<AdobeUserLicenseItem[] | null>(null);
  const [statusMsg, setStatusMsg] = useState(
    `Console Adobe (sem fontes) | Org: 2DED2FE5... | ${new Date().toLocaleString('pt-BR')}`
  );
  const [statusType, setStatusType] = useState<'info' | 'ok' | 'warn'>('info');

  // Filtros
  const [busca, setBusca] = useState('');
  const [filtroProduto, setFiltroProduto] = useState<'todos' | AdobeProdutoId>('todos');
  const [filtroStatus, setFiltroStatus] = useState<'todos' | AdobeUserStatus>('todos');

  // Modal de edição individual
  const [editingItem, setEditingItem] = useState<AdobeUserLicenseItem | null>(null);
  const [editProdutoId, setEditProdutoId] = useState<AdobeProdutoId>('acrobat-pro-dc');
  const [editStatus, setEditStatus] = useState<AdobeUserStatus>('ativo');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  const carregarDoBanco = useCallback(async () => {
    const { data: licData, error: licErr } = await supabase
      .from('adobe_licenses')
      .select('id,nome,total,atribuidas,tag,org_id,updated_at')
      .in('id', [
        'aplicativo-individual-edicao-4',
        'todos-os-apps-edicao-4',
        'acrobat-pro-dc',
      ]);

    if (!mountedRef.current) return;

    if (!licErr && Array.isArray(licData) && licData.length > 0) {
      const normalizedLic: AdobeLicenseItem[] = licData.map((r: any) => ({
        id: r.id as AdobeProdutoId,
        nome: r.nome,
        total: Number(r.total ?? 0),
        atribuidas: Number(r.atribuidas ?? 0),
        tag: r.tag ?? 'API disponível',
        org_id: r.org_id ?? '2DED2FE5...',
        updated_at: r.updated_at ?? new Date().toISOString(),
      }));
      setLicencas(normalizedLic);
    }

    const { data: userData, error: userErr } = await supabase
      .from('adobe_user_licenses')
      .select('id,email,nome,sobrenome,adobe_id,produto_id,produto_raw,status,source,updated_at')
      .in('produto_id', [
        'aplicativo-individual-edicao-4',
        'todos-os-apps-edicao-4',
        'acrobat-pro-dc',
      ])
      .order('nome', { ascending: true })
      .limit(5000);

    if (!mountedRef.current) return;

    if (!userErr && Array.isArray(userData)) {
      const mappedUsers: AdobeUserLicenseItem[] = userData.map((u: any) => {
        const pid = (u.produto_id as AdobeProdutoId) || 'acrobat-pro-dc';
        return {
          id: `${String(u.email).toLowerCase()}::${pid}`,
          email: String(u.email).toLowerCase(),
          nome: String(u.nome ?? ''),
          sobrenome: String(u.sobrenome ?? ''),
          adobe_id: String(u.adobe_id ?? ''),
          produto_id: pid,
          produto_nome: PRODUTOS_ADOBE[pid]?.nome ?? String(u.produto_raw ?? pid),
          status: (u.status as AdobeUserStatus) || 'ativo',
          source: (u.source as AdobeUserLicenseItem['source']) || 'console_sync',
          updated_at: u.updated_at ?? new Date().toISOString(),
        };
      });
      setUsuarios(mappedUsers);
    }
  }, []);

  const sincronizar = useCallback(async () => {
    setSyncing(true);
    setStatusType('info');
    setStatusMsg('Sincronizando com Supabase e Adobe Admin Console...');

    try {
      await carregarDoBanco();

      const { data, error } = await supabase.functions.invoke(
        'supabase-functions-adobe-licenses-index-ts'
      );

      if (!mountedRef.current) return;

      if (!error && Array.isArray(data?.licenses) && data.licenses.length > 0) {
        const filtradas = data.licenses
          .filter((l: any) => mapProdutoRawToId(String(l.nome || l.id || '')) !== null)
          .map((l: any) => {
            const pid =
              (PRODUTOS_ADOBE[l.id as AdobeProdutoId] ? l.id : mapProdutoRawToId(String(l.nome))) ||
              'acrobat-pro-dc';
            return {
              id: pid,
              nome: PRODUTOS_ADOBE[pid].nome,
              total: Number(l.total ?? PRODUTOS_ADOBE[pid].total),
              atribuidas: Number(l.atribuidas ?? 0),
              tag: l.tag ?? 'API disponível',
              org_id: l.org_id ?? '2DED2FE5...',
              updated_at: l.updated_at ?? new Date().toISOString(),
            } as AdobeLicenseItem;
          });

        if (filtradas.length > 0) {
          setLicencas(filtradas);
        }
      }

      setStatusType('ok');
      setStatusMsg(`Atualizado em ${new Date().toLocaleTimeString('pt-BR')} (sem fontes).`);
    } catch (e: any) {
      if (!mountedRef.current) return;
      setStatusType('warn');
      setStatusMsg(`Aviso na sincronização: ${e?.message || 'erro desconhecido'}`);
    } finally {
      if (mountedRef.current) setSyncing(false);
    }
  }, [carregarDoBanco]);

  useEffect(() => {
    mountedRef.current = true;
    sincronizar();
    return () => {
      mountedRef.current = false;
    };
  }, [sincronizar]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const { items, ignoradosSemProduto } = parseAdobeCsv(text);

      if (items.length === 0) {
        setStatusType('warn');
        setStatusMsg('Nenhuma atribuição válida dos 3 produtos Adobe encontrada no CSV.');
        return;
      }

      const existingKeys = new Set(usuarios.map((u) => `${u.email}::${u.produto_id}`));
      const importedKeys = new Set(items.map((u) => `${u.email}::${u.produto_id}`));

      let novos = 0;
      let atualizados = 0;
      for (const k of importedKeys) {
        if (existingKeys.has(k)) atualizados += 1;
        else novos += 1;
      }

      const ausentesAtivos = usuarios.filter(
        (u) => u.status === 'ativo' && !importedKeys.has(`${u.email}::${u.produto_id}`)
      ).length;

      setPendingCsvImport(items);
      setDiff({ novos, atualizados, ausentesAtivos, ignoradosSemProduto });
      setAba('usuarios');
      setStatusType('info');
      setStatusMsg(
        `CSV "${file.name}" lido (${items.length} vínculos). Clique em "Salvar no Banco" para aplicar.`
      );
    } finally {
      e.target.value = '';
    }
  };

  const aplicarCsvNoBanco = async () => {
    if (!pendingCsvImport || pendingCsvImport.length === 0) return;
    setSavingDb(true);
    setStatusType('info');
    setStatusMsg('Gravando usuários e reconciliando licenças no Supabase...');

    try {
      const importedKeys = new Set(pendingCsvImport.map((u) => `${u.email}::${u.produto_id}`));

      // Upsert em lotes de 200
      const chunkSize = 200;
      for (let i = 0; i < pendingCsvImport.length; i += chunkSize) {
        const batch = pendingCsvImport.slice(i, i + chunkSize).map((item) => ({
          email: item.email,
          nome: item.nome,
          sobrenome: item.sobrenome,
          adobe_id: item.adobe_id,
          produto_id: item.produto_id,
          produto_raw: item.produto_nome,
          status: 'ativo',
          source: 'csv_import',
          updated_at: new Date().toISOString(),
        }));

        const { error } = await supabase
          .from('adobe_user_licenses')
          .upsert(batch, { onConflict: 'email,produto_id' });

        if (error) throw error;
      }

      // Marca como removido quem estava ativo e não veio no CSV
      const paraRemover = usuarios.filter(
        (u) => u.status === 'ativo' && !importedKeys.has(`${u.email}::${u.produto_id}`)
      );

      for (const rem of paraRemover) {
        const { error } = await supabase
          .from('adobe_user_licenses')
          .update({ status: 'removido', updated_at: new Date().toISOString() })
          .eq('email', rem.email)
          .eq('produto_id', rem.produto_id);
        if (error) throw error;
      }

      // Recalcula contadores por produto (usuários únicos ativos)
      const allActive = await supabase
        .from('adobe_user_licenses')
        .select('email,produto_id')
        .eq('status', 'ativo');

      if (allActive.error) throw allActive.error;

      const setsByProd: Record<AdobeProdutoId, Set<string>> = {
        'aplicativo-individual-edicao-4': new Set(),
        'todos-os-apps-edicao-4': new Set(),
        'acrobat-pro-dc': new Set(),
      };

      for (const row of allActive.data || []) {
        const pid = row.produto_id as AdobeProdutoId;
        if (setsByProd[pid]) {
          setsByProd[pid].add(String(row.email).toLowerCase());
        }
      }

      for (const pid of Object.keys(PRODUTOS_ADOBE) as AdobeProdutoId[]) {
        const count = setsByProd[pid].size;
        const { error } = await supabase
          .from('adobe_licenses')
          .update({ atribuidas: count, updated_at: new Date().toISOString() })
          .eq('id', pid);
        if (error) throw error;
      }

      await supabase.from('adobe_audit_logs').insert({
        actor_email: actorEmail,
        action: 'CSV_IMPORT_SYNC',
        email_alvo: '*',
        produto_id: null,
        details: {
          total_lidos: pendingCsvImport.length,
          removidos: paraRemover.length,
        },
      });

      setPendingCsvImport(null);
      await carregarDoBanco();
      setStatusType('ok');
      setStatusMsg(
        `Banco atualizado com sucesso (${pendingCsvImport.length} ativos, ${paraRemover.length} marcados como removido).`
      );
    } catch (err: any) {
      setStatusType('warn');
      setStatusMsg(`Erro ao salvar no banco: ${err?.message || 'falha desconhecida'}`);
    } finally {
      setSavingDb(false);
    }
  };

  const abrirEdicao = (item: AdobeUserLicenseItem) => {
    setEditingItem(item);
    setEditProdutoId(item.produto_id);
    setEditStatus(item.status);
  };

  const salvarEdicaoUsuario = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setSavingDb(true);

    try {
      const now = new Date().toISOString();
      const { error: upsertErr } = await supabase.from('adobe_user_licenses').upsert(
        {
          email: editingItem.email,
          nome: editingItem.nome,
          sobrenome: editingItem.sobrenome,
          adobe_id: editingItem.adobe_id,
          produto_id: editProdutoId,
          produto_raw: PRODUTOS_ADOBE[editProdutoId].nome,
          status: editStatus,
          source: 'manual',
          updated_at: now,
        },
        { onConflict: 'email,produto_id' }
      );
      if (upsertErr) throw upsertErr;

      if (editProdutoId !== editingItem.produto_id) {
        const { error: remErr } = await supabase
          .from('adobe_user_licenses')
          .update({ status: 'removido', updated_at: now })
          .eq('email', editingItem.email)
          .eq('produto_id', editingItem.produto_id);
        if (remErr) throw remErr;
      }

      await supabase.from('adobe_audit_logs').insert({
        actor_email: actorEmail,
        action: 'MANUAL_EDIT',
        email_alvo: editingItem.email,
        produto_id: editProdutoId,
        details: {
          de_produto: editingItem.produto_id,
          para_produto: editProdutoId,
          status: editStatus,
        },
      });

      setEditingItem(null);
      await carregarDoBanco();
      setStatusType('ok');
      setStatusMsg(`Licença de ${editingItem.email} atualizada.`);
    } catch (err: any) {
      setStatusType('warn');
      setStatusMsg(`Erro ao editar usuário: ${err?.message || 'falha'}`);
    } finally {
      setSavingDb(false);
    }
  };

  const revogarUsuario = async (item: AdobeUserLicenseItem) => {
    if (!window.confirm(`Marcar licença ${item.produto_nome} de ${item.email} como REMOVIDO?`)) {
      return;
    }
    setSavingDb(true);
    try {
      const now = new Date().toISOString();
      const { error } = await supabase
        .from('adobe_user_licenses')
        .update({ status: 'removido', updated_at: now })
        .eq('email', item.email)
        .eq('produto_id', item.produto_id);
      if (error) throw error;

      await supabase.from('adobe_audit_logs').insert({
        actor_email: actorEmail,
        action: 'REVOKE_LICENSE',
        email_alvo: item.email,
        produto_id: item.produto_id,
        details: { status: 'removido' },
      });

      await carregarDoBanco();
      setStatusType('ok');
      setStatusMsg(`Licença removida para ${item.email}.`);
    } catch (err: any) {
      setStatusType('warn');
      setStatusMsg(`Erro ao revogar: ${err?.message || 'falha'}`);
    } finally {
      setSavingDb(false);
    }
  };

  const listaExibicaoUsuarios = useMemo(() => {
    if (!pendingCsvImport) return usuarios;
    const map = new Map<string, AdobeUserLicenseItem>();
    usuarios.forEach((u) => map.set(u.id, u));
    pendingCsvImport.forEach((u) => map.set(u.id, u));
    return Array.from(map.values()).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [usuarios, pendingCsvImport]);

  const usuariosFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return listaExibicaoUsuarios.filter((u) => {
      if (filtroProduto !== 'todos' && u.produto_id !== filtroProduto) return false;
      if (filtroStatus !== 'todos' && u.status !== filtroStatus) return false;
      if (!q) return true;
      return (
        `${u.nome} ${u.sobrenome}`.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.produto_nome.toLowerCase().includes(q)
      );
    });
  }, [listaExibicaoUsuarios, busca, filtroProduto, filtroStatus]);

  const exportarCsv = () => {
    if (aba === 'usuarios') {
      downloadCsv(
        'adobe_usuarios_produtos.csv',
        ['Nome', 'Sobrenome', 'Email', 'Produto', 'Status', 'Origem'],
        usuariosFiltrados.map((u) => [
          u.nome,
          u.sobrenome,
          u.email,
          u.produto_nome,
          u.status,
          u.source,
        ])
      );
      return;
    }
    downloadCsv(
      'adobe_licencas.csv',
      ['Produto', 'Atribuidas', 'Total', 'Disponiveis'],
      licencas.map((l) => [l.nome, l.atribuidas, l.total, Math.max(0, l.total - l.atribuidas)])
    );
  };

  return (
    <div className="bg-[#020C1A] min-h-screen p-4 sm:p-6 text-white">
      <div className="max-w-[1160px] mx-auto space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-[22px] font-bold">Adobe - Produtos & Usuários</h1>
              <span className="text-[10px] px-2 py-1 rounded bg-[#FF0000]/20 border border-[#FF0000]/30 text-red-300 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" /> @senado - SYNC
              </span>
              {(syncing || savingDb) && (
                <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />
              )}
            </div>
            <p
              className={`text-[12px] mt-1 flex items-center gap-1.5 ${
                statusType === 'warn'
                  ? 'text-amber-300'
                  : statusType === 'ok'
                    ? 'text-emerald-300'
                    : 'text-zinc-400'
              }`}
            >
              {statusType === 'warn' && <AlertTriangle className="w-3.5 h-3.5 shrink-0" />}
              {statusType === 'ok' && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
              <span className="break-words">{statusMsg}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="h-9 px-3.5 bg-[#0e213f] border border-white/15 rounded-lg text-[12px] flex items-center gap-2 hover:bg-[#162f59] cursor-pointer"
            >
              <Upload className="w-4 h-4" /> Importar users.csv
            </button>
            {pendingCsvImport && (
              <button
                type="button"
                onClick={aplicarCsvNoBanco}
                disabled={savingDb}
                className="h-9 px-3.5 bg-emerald-500 text-black font-bold rounded-lg text-[12px] flex items-center gap-2 hover:bg-emerald-400 disabled:opacity-50 cursor-pointer"
              >
                <Database className="w-4 h-4" />
                {savingDb ? 'Salvando...' : 'Salvar no Banco'}
              </button>
            )}
            <button
              type="button"
              onClick={exportarCsv}
              className="h-9 px-3.5 bg-[#0e213f] border border-white/10 rounded-lg text-[12px] flex items-center gap-2 hover:bg-[#162f59] cursor-pointer"
            >
              <Download className="w-4 h-4" /> Exportar
            </button>
            <button
              type="button"
              onClick={sincronizar}
              disabled={syncing}
              className="h-9 px-4 bg-[#D4AF37] text-black rounded-lg text-[12px] font-bold flex items-center gap-2 hover:bg-[#e6c143] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Atualizando...' : 'Atualizar'}
            </button>
          </div>
        </div>

        {/* Abas */}
        <div className="flex items-center gap-2 border-b border-white/10 pb-3">
          <button
            type="button"
            onClick={() => setAba('licencas')}
            className={`px-3.5 py-2 rounded-lg text-[12px] font-semibold flex items-center gap-2 cursor-pointer ${
              aba === 'licencas'
                ? 'bg-[#D4AF37] text-black'
                : 'bg-[#0a1930] text-zinc-300 border border-white/10'
            }`}
          >
            <Layers className="w-4 h-4" /> Produtos ({licencas.length})
          </button>
          <button
            type="button"
            onClick={() => setAba('usuarios')}
            className={`px-3.5 py-2 rounded-lg text-[12px] font-semibold flex items-center gap-2 cursor-pointer ${
              aba === 'usuarios'
                ? 'bg-[#D4AF37] text-black'
                : 'bg-[#0a1930] text-zinc-300 border border-white/10'
            }`}
          >
            <Users className="w-4 h-4" /> Usuários ({listaExibicaoUsuarios.length})
          </button>
        </div>

        {/* Resumo do diff CSV */}
        {diff && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-[#0a1930] border border-emerald-500/30 rounded-xl p-3">
              <div className="text-[11px] text-zinc-400 uppercase">Novos vínculos</div>
              <div className="text-xl font-bold text-emerald-400">{diff.novos}</div>
            </div>
            <div className="bg-[#0a1930] border border-sky-500/30 rounded-xl p-3">
              <div className="text-[11px] text-zinc-400 uppercase">Atualizados</div>
              <div className="text-xl font-bold text-sky-400">{diff.atualizados}</div>
            </div>
            <div className="bg-[#0a1930] border border-amber-500/30 rounded-xl p-3">
              <div className="text-[11px] text-zinc-400 uppercase">Ausentes no CSV</div>
              <div className="text-xl font-bold text-amber-400">{diff.ausentesAtivos}</div>
            </div>
            <div className="bg-[#0a1930] border border-white/10 rounded-xl p-3">
              <div className="text-[11px] text-zinc-400 uppercase">Sem produto / Fontes</div>
              <div className="text-xl font-bold text-zinc-300">{diff.ignoradosSemProduto}</div>
            </div>
          </div>
        )}

        {aba === 'licencas' ? (
          <div className="bg-[#0a1930] border border-white/10 rounded-xl overflow-hidden">
            <div className="hidden md:grid grid-cols-12 px-5 py-3 text-[11px] font-semibold text-zinc-400 uppercase border-b border-white/10">
              <div className="col-span-6">Produto</div>
              <div className="col-span-2">Quantidade</div>
              <div className="col-span-1">Tag</div>
              <div className="col-span-3">Utilização</div>
            </div>

            {licencas.map((p) => {
              const disp = Math.max(0, p.total - p.atribuidas);
              const pct = p.total ? Math.min(100, (p.atribuidas / p.total) * 100) : 0;
              return (
                <div
                  key={p.id}
                  className="grid grid-cols-1 md:grid-cols-12 gap-3 px-5 py-3.5 items-center border-b border-white/[0.05] hover:bg-white/[0.03]"
                >
                  <div className="md:col-span-6 flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 shrink-0 rounded bg-gradient-to-br from-[#FF0000] to-[#FF6A00] flex items-center justify-center text-[12px] font-black">
                      A
                    </div>
                    <span className="text-[13px] truncate">{p.nome}</span>
                  </div>
                  <div className="md:col-span-2 text-[13px]">
                    <span className="font-bold">{p.atribuidas}</span>
                    <span className="text-zinc-400"> de {p.total}</span>
                    <div className={`text-[11px] ${disp < 10 ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {disp} disponíveis
                    </div>
                  </div>
                  <div className="md:col-span-1">
                    {p.tag && (
                      <span className="text-[10px] px-2 py-1 rounded bg-white/10 border border-white/20 inline-block">
                        {p.tag}
                      </span>
                    )}
                  </div>
                  <div className="md:col-span-3 flex items-center gap-3">
                    <div className="flex-1 md:w-[160px] h-2 bg-[#10233f] rounded-full overflow-hidden">
                      <div className="h-full bg-[#D4AF37]" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="text-[12px] text-zinc-400 shrink-0">
                      {p.atribuidas}/{p.total}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="bg-[#0a1930] border border-white/10 rounded-xl p-3 flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar por nome, e-mail ou produto..."
                  className="w-full h-9 pl-9 pr-3 bg-[#020C1A] border border-white/10 rounded-lg text-[12px] text-white"
                />
              </div>
              <select
                value={filtroProduto}
                onChange={(e) => setFiltroProduto(e.target.value as 'todos' | AdobeProdutoId)}
                className="h-9 px-3 bg-[#020C1A] border border-white/10 rounded-lg text-[12px] text-white"
              >
                <option value="todos">Todos os produtos</option>
                <option value="aplicativo-individual-edicao-4">Aplicativo individual - Edição 4</option>
                <option value="todos-os-apps-edicao-4">Todos os Apps - Edição 4</option>
                <option value="acrobat-pro-dc">Acrobat Pro DC</option>
              </select>
              <select
                value={filtroStatus}
                onChange={(e) => setFiltroStatus(e.target.value as 'todos' | AdobeUserStatus)}
                className="h-9 px-3 bg-[#020C1A] border border-white/10 rounded-lg text-[12px] text-white"
              >
                <option value="todos">Todos os status</option>
                <option value="ativo">Ativo</option>
                <option value="pendente">Pendente</option>
                <option value="removido">Removido</option>
              </select>
            </div>

            {usuariosFiltrados.length === 0 ? (
              <div className="bg-[#0a1930] border border-white/10 rounded-xl p-8 text-center text-[13px] text-zinc-400">
                Nenhum usuário encontrado. Importe o <strong>users.csv</strong> para atualizar.
              </div>
            ) : (
              <>
                <div className="hidden md:block bg-[#0a1930] border border-white/10 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="text-[11px] font-semibold text-zinc-400 uppercase border-b border-white/10">
                        <th className="px-5 py-3">Usuário</th>
                        <th className="px-4 py-3">Produto Adobe</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05] text-[13px]">
                      {usuariosFiltrados.map((u) => (
                        <tr key={u.id} className="hover:bg-white/[0.03]">
                          <td className="px-5 py-3">
                            <div className="font-medium text-white">
                              {u.nome} {u.sobrenome}
                            </div>
                            <div className="text-[11px] text-zinc-400">{u.email}</div>
                          </td>
                          <td className="px-4 py-3 text-zinc-200">{u.produto_nome}</td>
                          <td className="px-4 py-3">
                            <span
                              className={`text-[11px] px-2 py-0.5 rounded border ${
                                u.status === 'ativo'
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                  : u.status === 'pendente'
                                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                                    : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                              }`}
                            >
                              {u.status}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3 text-xs">
                              <button
                                type="button"
                                onClick={() => abrirEdicao(u)}
                                className="text-[#D4AF37] hover:underline flex items-center gap-1 cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" /> Editar
                              </button>
                              {u.status !== 'removido' && (
                                <button
                                  type="button"
                                  onClick={() => revogarUsuario(u)}
                                  className="text-rose-400 hover:underline flex items-center gap-1 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" /> Remover
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="grid grid-cols-1 gap-2.5 md:hidden">
                  {usuariosFiltrados.map((u) => (
                    <div
                      key={u.id}
                      className="bg-[#0a1930] border border-white/10 rounded-xl p-3.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold truncate">
                            {u.nome} {u.sobrenome}
                          </div>
                          <div className="text-[11px] text-zinc-400 truncate">{u.email}</div>
                        </div>
                        <span className="text-[10px] px-2 py-0.5 rounded bg-white/10 text-zinc-200 shrink-0">
                          {u.status}
                        </span>
                      </div>
                      <div className="text-[12px] text-zinc-200">{u.produto_nome}</div>
                      <div className="flex items-center gap-4 pt-1 text-xs">
                        <button
                          type="button"
                          onClick={() => abrirEdicao(u)}
                          className="text-[#D4AF37] flex items-center gap-1"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Editar
                        </button>
                        {u.status !== 'removido' && (
                          <button
                            type="button"
                            onClick={() => revogarUsuario(u)}
                            className="text-rose-400 flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Remover
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {/* Modal de edição individual */}
        {editingItem && (
          <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
            <div className="bg-[#0a1930] border border-white/15 rounded-2xl w-full max-w-md">
              <div className="flex items-center justify-between p-4 border-b border-white/10">
                <h3 className="font-bold text-sm">Editar Produto Adobe</h3>
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="text-zinc-400 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={salvarEdicaoUsuario} className="p-4 space-y-3">
                <div>
                  <label className="text-[11px] text-zinc-400 uppercase">Usuário</label>
                  <div className="text-sm font-medium mt-0.5">{editingItem.email}</div>
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 uppercase">Produto</label>
                  <select
                    value={editProdutoId}
                    onChange={(e) => setEditProdutoId(e.target.value as AdobeProdutoId)}
                    className="w-full mt-1 h-10 px-3 bg-[#020C1A] border border-white/15 rounded-lg text-sm text-white"
                  >
                    <option value="aplicativo-individual-edicao-4">
                      Aplicativo individual - Edição 4
                    </option>
                    <option value="todos-os-apps-edicao-4">Todos os Apps - Edição 4</option>
                    <option value="acrobat-pro-dc">Acrobat Pro DC</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 uppercase">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as AdobeUserStatus)}
                    className="w-full mt-1 h-10 px-3 bg-[#020C1A] border border-white/15 rounded-lg text-sm text-white"
                  >
                    <option value="ativo">ativo</option>
                    <option value="pendente">pendente</option>
                    <option value="removido">removido</option>
                  </select>
                </div>
                <div className="flex gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingItem(null)}
                    className="flex-1 h-10 rounded-lg bg-white/10 text-sm cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={savingDb}
                    className="flex-1 h-10 rounded-lg bg-[#D4AF37] text-black font-bold text-sm cursor-pointer"
                  >
                    {savingDb ? 'Salvando...' : 'Salvar'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
