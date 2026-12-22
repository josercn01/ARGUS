import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from '../lib/supabase';
import * as XLSX from 'xlsx';
import {
  Upload,
  AlertTriangle,
  Search,
  RefreshCw,
  FileSpreadsheet,
  Database,
  Plus,
  Edit2,
  Trash2,
  X,
  BarChart3,
  User,
  Clock,
  Shield,
  Briefcase,
  RotateCcw,
  CheckCircle2,
  Copy,
} from 'lucide-react';

export interface AdminRecord {
  id?: string;
  endereco_logico: string;
  administradores: string;
  usuario_login?: string;
  tipo_login?: string;
  grupo_lotacao?: string;
  departamento?: string;
  vinculo_funcional?: string;
  cargo_original?: string;
  localizacao_estacao?: string;
  justificativa_obs?: string;
  setor?: string;
  justificativa?: string;
  alerta?: string | null;
  modificado_por?: string;
  updated_at?: string;
}

export interface HistoryItem {
  id: string;
  endereco_logico: string;
  administradores_antigos: string;
  administradores_novos: string;
  modificado_por: string;
  updated_at: string;
  tipo_acao: string;
}

type ImportStatus = 'idle' | 'reading' | 'grouping' | 'uploading' | 'success' | 'error';

function normalizeHeader(h: string): string {
  return String(h || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function extractSheetRowsWithRealHeader(ws: XLSX.WorkSheet): Record<string, string>[] {
  const rawMatrix = XLSX.utils.sheet_to_json<any[]>(ws, { header: 1, defval: '' });
  if (!rawMatrix.length) return [];

  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(rawMatrix.length, 15); i++) {
    const rowNorm = rawMatrix[i].map((c: any) => normalizeHeader(c));
    if (
      rowNorm.some((c) => c.includes('estacao de trabalho') || c.includes('endereco logico')) &&
      rowNorm.some((c) => c === 'usuario' || c.includes('administradores'))
    ) {
      headerRowIdx = i;
      break;
    }
  }

  const headers = rawMatrix[headerRowIdx].map((c: any) => String(c || '').trim());
  const records: Record<string, string>[] = [];

  for (let r = headerRowIdx + 1; r < rawMatrix.length; r++) {
    const row = rawMatrix[r];
    if (!row || row.every((c: any) => String(c ?? '').trim() === '')) continue;

    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = String(row[idx] ?? '').trim();
    });
    records.push(obj);
  }

  return records;
}

function isGenericLogin(tipoLogin?: string, admins?: string): boolean {
  const t = (tipoLogin || '').toUpperCase();
  if (
    t.includes('GENÉRICO') ||
    t.includes('GENERICO') ||
    t.includes('SERVIÇO') ||
    t.includes('SERVICO') ||
    t.includes('GRUPO')
  ) {
    return true;
  }
  const a = (admins || '').toUpperCase();
  return (
    a.includes('SEC-ADMINISTRADORES') ||
    a.includes('SVC-') ||
    a.includes('ADM-') ||
    a.includes('GRUPO') ||
    a.includes('GENÉRICO') ||
    a.includes('GENERICO')
  );
}

function contarAdmins(adminsStr?: string): number {
  if (!adminsStr) return 0;
  return adminsStr
    .split(/[|,]/)
    .map((s) => s.trim())
    .filter((s) => s && s !== '(Nenhum)' && s !== '(Excluído)').length;
}

function calcularAlertaRecord(rec: Partial<AdminRecord>): string {
  const admins = (rec.administradores || '').trim();
  const qtd = contarAdmins(admins);
  const dept = (rec.departamento || '').trim().toUpperCase();
  const motivos: string[] = [];

  if (qtd === 0) motivos.push('SEM ADMIN');
  if (isGenericLogin(rec.tipo_login, admins)) motivos.push('GENÉRICO / SERVIÇO');
  if (qtd > 2) motivos.push(`MÚLTIPLOS ADMINS (${qtd})`);
  if (!dept || dept === 'GERAL' || dept === 'NÃO DEFINIDO' || dept === 'NAO DEFINIDO') {
    motivos.push('SEM DEPARTAMENTO');
  }

  return motivos.length ? motivos.join(' | ') : 'OK';
}

export const AdminLocais: React.FC = () => {
  const [data, setData] = useState<AdminRecord[]>([]);
  const [historico, setHistorico] = useState<HistoryItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [importing, setImporting] = useState<boolean>(false);
  const [deletingAll, setDeletingAll] = useState<boolean>(false);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [search, setSearch] = useState<string>('');
  const [filterAlerta, setFilterAlerta] = useState<boolean>(false);

  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [importStatus, setImportStatus] = useState<ImportStatus>('idle');
  const [importProgress, setImportProgress] = useState<number>(0);
  const [importStep, setImportStep] = useState<string>('');
  const [importLogs, setImportLogs] = useState<string[]>([]);
  const [importError, setImportError] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
  const [currentRecord, setCurrentRecord] = useState<Partial<AdminRecord>>({});
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [isHistoryModalOpen, setIsHistoryModalOpen] = useState<boolean>(false);

  useEffect(() => {
    loadData();
    loadHistorico();
  }, []);

  const appendImportLog = (msg: string) => {
    const hora = new Date().toLocaleTimeString('pt-BR');
    setImportLogs((prev) => [...prev, `[${hora}] ${msg}`]);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
      if (!supabaseUrl || !supabaseKey) throw new Error('Credenciais não encontradas');

      const headers = {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
      };

      let allData: AdminRecord[] = [];
      let from = 0;
      const pageSize = 1000;

      while (true) {
        const res = await fetch(
          `${supabaseUrl}/rest/v1/administradores_locais?select=*&order=endereco_logico.asc&limit=${pageSize}&offset=${from}`,
          { headers }
        );
        if (!res.ok) throw new Error(`Erro HTTP ${res.status}`);
        const chunk: AdminRecord[] = await res.json();
        allData = [...allData, ...chunk];
        if (chunk.length < pageSize) break;
        from += pageSize;
      }

      setData(allData);
    } catch (err: any) {
      console.error(`Erro ao carregar dados: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  const loadHistorico = async () => {
    try {
      const { data: histData, error } = await supabase
        .from('administradores_locais_historico')
        .select('*')
        .order('updated_at', { ascending: false })
        .limit(50);

      if (error) {
        setHistorico([]);
        return;
      }
      setHistorico(histData || []);
    } catch {
      setHistorico([]);
    }
  };

  const registrarHistorico = async (
    endereco: string,
    adminsAntigos: string,
    adminsNovos: string,
    acao: string,
    nomeLogado?: string,
    emailLogado?: string
  ) => {
    try {
      let autorStr =
        nomeLogado && emailLogado ? `${nomeLogado} (${emailLogado})` : nomeLogado || 'Administrador TI';
      if (!nomeLogado) {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const n =
            user.user_metadata?.name || user.user_metadata?.full_name || user.email || 'Administrador TI';
          const e = user.email || '';
          autorStr = e ? `${n} (${e})` : n;
        }
      }

      const { error } = await supabase.from('administradores_locais_historico').insert([
        {
          endereco_logico: endereco,
          administradores_antigos: adminsAntigos,
          administradores_novos: adminsNovos,
          modificado_por: autorStr,
          updated_at: new Date().toISOString(),
          tipo_acao: acao,
        },
      ]);

      if (!error) await loadHistorico();
    } catch (err) {
      console.error('Erro crítico ao registrar histórico:', err);
    }
  };

  const handleDeleteAllBase = async () => {
    const totalAtual = data.length;
    if (totalAtual === 0) {
      alert('A base de administradores já está vazia.');
      return;
    }

    const confirmou = window.confirm(
      `ATENÇÃO: Isso vai apagar TODOS os ${totalAtual} registros da base de administradores locais. Deseja continuar?`
    );
    if (!confirmou) return;

    const digitado = window.prompt('Para confirmar a exclusão total da base, digite EXCLUIR:');
    if (digitado !== 'EXCLUIR') {
      alert('Exclusão cancelada.');
      return;
    }

    setDeletingAll(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const nomeUsuario =
        user?.user_metadata?.name || user?.user_metadata?.full_name || user?.email || 'Administrador TI';
      const emailUsuario = user?.email || '';

      const { error } = await supabase
        .from('administradores_locais')
        .delete()
        .neq('endereco_logico', '');
      if (error) throw error;

      await registrarHistorico(
        'BASE_COMPLETA',
        `${totalAtual} estações`,
        '(Base apagada)',
        'LIMPEZA TOTAL',
        nomeUsuario,
        emailUsuario
      );

      setData([]);
      alert(`Base apagada com sucesso (${totalAtual} registros removidos).`);
      await loadData();
    } catch (err: any) {
      alert(`Erro ao apagar toda a base: ${err.message}`);
    } finally {
      setDeletingAll(false);
    }
  };

  const topDepartamentos = useMemo(() => {
    const counts: Record<string, number> = {};
    data.forEach((item) => {
      const dept = (item.departamento || 'Não Definido').trim() || 'Não Definido';
      counts[dept] = (counts[dept] || 0) + 1;
    });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]);
  }, [data]);

  const totalRegistros = data.length;
  const totalAdminsGeral = useMemo(
    () => data.reduce((acc, item) => acc + contarAdmins(item.administradores), 0),
    [data]
  );

  const { totalUsuariosPadrao, totalGenericosServico } = useMemo(() => {
    let padrao = 0;
    let generico = 0;
    data.forEach((item) => {
      const qtd = Math.max(1, contarAdmins(item.administradores));
      if (isGenericLogin(item.tipo_login, item.administradores)) {
        generico += qtd;
      } else {
        padrao += qtd;
      }
    });
    return { totalUsuariosPadrao: padrao, totalGenericosServico: generico };
  }, [data]);

  const totalAdminsCard = totalUsuariosPadrao + totalGenericosServico;
  const pctPadrao = totalAdminsCard > 0 ? ((totalUsuariosPadrao / totalAdminsCard) * 100).toFixed(1) : '0.0';
  const pctGenericos = totalAdminsCard > 0 ? ((totalGenericosServico / totalAdminsCard) * 100).toFixed(1) : '0.0';

  const totalAlertas = useMemo(
    () =>
      data.filter((i) => {
        const alertaEfetivo = (i.alerta && i.alerta.trim()) || calcularAlertaRecord(i);
        return alertaEfetivo.toUpperCase() !== 'OK';
      }).length,
    [data]
  );

  const handleOpenNewModal = () => {
    setCurrentRecord({
      endereco_logico: '',
      administradores: '',
      usuario_login: '',
      tipo_login: 'USUÁRIO PADRÃO',
      grupo_lotacao: '',
      departamento: '',
      vinculo_funcional: '',
      cargo_original: '',
      localizacao_estacao: '',
      justificativa_obs: '',
      alerta: 'OK',
    });
    setIsEditing(false);
    setIsModalOpen(true);
  };

  const handleOpenEditModal = (record: AdminRecord) => {
    setCurrentRecord({ ...record });
    setIsEditing(true);
    setIsModalOpen(true);
  };

  const handleSaveRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentRecord.endereco_logico || !currentRecord.administradores) {
      alert('Preencha a Estação de trabalho e os Administradores.');
      return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    const nomeUsuario =
      user?.user_metadata?.name || user?.user_metadata?.full_name || user?.email || 'Administrador TI';
    const emailUsuario = user?.email || '';
    const modificadoPorStr = emailUsuario ? `${nomeUsuario} (${emailUsuario})` : nomeUsuario;

    const host = currentRecord.endereco_logico.trim().toUpperCase();
    const adminsNovos = currentRecord.administradores.trim();
    const alertaCalculado = calcularAlertaRecord({
      ...currentRecord,
      endereco_logico: host,
      administradores: adminsNovos,
    });

    const payload: AdminRecord = {
      endereco_logico: host,
      administradores: adminsNovos,
      usuario_login: currentRecord.usuario_login?.trim() || adminsNovos,
      tipo_login: currentRecord.tipo_login?.trim() || 'USUÁRIO PADRÃO',
      grupo_lotacao: currentRecord.grupo_lotacao?.trim() || '',
      departamento: currentRecord.departamento?.trim() || 'Geral',
      vinculo_funcional: currentRecord.vinculo_funcional?.trim() || '',
      cargo_original: currentRecord.cargo_original?.trim() || '',
      localizacao_estacao: currentRecord.localizacao_estacao?.trim() || '',
      justificativa_obs: currentRecord.justificativa_obs?.trim() || '',
      setor: currentRecord.grupo_lotacao?.trim() || currentRecord.departamento?.trim() || 'Geral',
      justificativa: currentRecord.justificativa_obs?.trim() || '',
      alerta: alertaCalculado,
      modificado_por: modificadoPorStr,
      updated_at: new Date().toISOString(),
    };

    try {
      if (isEditing && currentRecord.id) {
        const antigo = data.find((i) => i.id === currentRecord.id);
        const { error } = await supabase
          .from('administradores_locais')
          .update(payload)
          .eq('id', currentRecord.id);
        if (error) throw error;
        await registrarHistorico(
          host,
          antigo?.administradores || '',
          adminsNovos,
          'EDIÇÃO',
          nomeUsuario,
          emailUsuario
        );
      } else {
        const { error } = await supabase.from('administradores_locais').insert([payload]);
        if (error) throw error;
        await registrarHistorico(host, '(Nenhum)', adminsNovos, 'CRIAÇÃO', nomeUsuario, emailUsuario);
      }

      setIsModalOpen(false);
      await loadData();
    } catch (err: any) {
      alert(`Erro ao salvar registro: ${err.message}`);
    }
  };

  const handleDeleteRecord = async (id: string, host: string, admins: string) => {
    if (!confirm(`Deseja realmente excluir o registro da estação ${host}?`)) return;
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const nomeUsuario =
        user?.user_metadata?.name || user?.user_metadata?.full_name || user?.email || 'Administrador TI';
      const emailUsuario = user?.email || '';

      const { error } = await supabase.from('administradores_locais').delete().eq('id', id);
      if (error) throw error;

      await registrarHistorico(host, admins, '(Excluído)', 'EXCLUSÃO', nomeUsuario, emailUsuario);
      await loadData();
    } catch (err: any) {
      alert(`Erro ao excluir: ${err.message}`);
    }
  };

  const handleDesfazerAlteracao = async (itemHist: HistoryItem) => {
    if (itemHist.tipo_acao === 'LIMPEZA TOTAL' || itemHist.endereco_logico === 'BASE_COMPLETA') {
      alert('Limpeza total não pode ser revertida automaticamente. Reimporte a planilha de backup.');
      return;
    }

    if (
      !window.confirm(
        `Deseja reverter a ação "${itemHist.tipo_acao}" na estação ${itemHist.endereco_logico}?`
      )
    ) {
      return;
    }

    setRevertingId(itemHist.id);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const nomeUsuario =
        user?.user_metadata?.name || user?.user_metadata?.full_name || user?.email || 'Administrador TI';
      const emailUsuario = user?.email || '';
      const modificadoPorStr = emailUsuario
        ? `${nomeUsuario} (${emailUsuario}) (REVERSÃO)`
        : `${nomeUsuario} (REVERSÃO)`;

      const host = itemHist.endereco_logico.trim().toUpperCase();
      const existente = data.find((i) => i.endereco_logico.toUpperCase() === host);

      if (itemHist.tipo_acao === 'CRIAÇÃO' || itemHist.administradores_antigos === '(Nenhum)') {
        if (existente?.id) {
          const { error } = await supabase.from('administradores_locais').delete().eq('id', existente.id);
          if (error) throw error;
        }
        await registrarHistorico(
          host,
          itemHist.administradores_novos,
          '(Removido por reversão)',
          'REVERSÃO',
          nomeUsuario,
          emailUsuario
        );
      } else if (itemHist.tipo_acao === 'EXCLUSÃO' || itemHist.administradores_novos === '(Excluído)') {
        const adminsRestaurados = itemHist.administradores_antigos || '';
        const payloadRestaurado: AdminRecord = {
          endereco_logico: host,
          administradores: adminsRestaurados,
          usuario_login: adminsRestaurados,
          tipo_login: isGenericLogin('', adminsRestaurados)
            ? 'LOGIN GENÉRICO / GRUPO DE USUÁRIOS'
            : 'USUÁRIO PADRÃO',
          departamento: 'Geral',
          alerta: calcularAlertaRecord({
            endereco_logico: host,
            administradores: adminsRestaurados,
            departamento: 'Geral',
          }),
          modificado_por: modificadoPorStr,
          updated_at: new Date().toISOString(),
        };
        const { error } = await supabase
          .from('administradores_locais')
          .upsert([payloadRestaurado], { onConflict: 'endereco_logico' });
        if (error) throw error;

        await registrarHistorico(
          host,
          '(Excluído)',
          adminsRestaurados,
          'REVERSÃO',
          nomeUsuario,
          emailUsuario
        );
      } else {
        const adminsAntigos = itemHist.administradores_antigos || '';
        const alertaRecalc = calcularAlertaRecord({
          endereco_logico: host,
          administradores: adminsAntigos,
          departamento: existente?.departamento,
          tipo_login: existente?.tipo_login,
        });

        if (existente?.id) {
          const { error } = await supabase
            .from('administradores_locais')
            .update({
              administradores: adminsAntigos,
              usuario_login: adminsAntigos,
              alerta: alertaRecalc,
              modificado_por: modificadoPorStr,
              updated_at: new Date().toISOString(),
            })
            .eq('id', existente.id);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('administradores_locais')
            .upsert(
              [
                {
                  endereco_logico: host,
                  administradores: adminsAntigos,
                  usuario_login: adminsAntigos,
                  departamento: 'Geral',
                  alerta: alertaRecalc,
                  modificado_por: modificadoPorStr,
                  updated_at: new Date().toISOString(),
                },
              ],
              { onConflict: 'endereco_logico' }
            );
          if (error) throw error;
        }

        await registrarHistorico(
          host,
          itemHist.administradores_novos,
          adminsAntigos,
          'REVERSÃO',
          nomeUsuario,
          emailUsuario
        );
      }

      alert(`Alteração revertida com sucesso para ${host}.`);
      setIsHistoryModalOpen(false);
      await loadData();
    } catch (err: any) {
      alert(`Erro ao desfazer alteração: ${err.message}`);
    } finally {
      setRevertingId(null);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImporting(true);
    setImportModalOpen(true);
    setImportStatus('reading');
    setImportProgress(5);
    setImportStep('Lendo arquivo e identificando cabeçalho...');
    setImportError(null);
    setImportLogs([]);
    appendImportLog(`Arquivo selecionado: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`);

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const nomeUsuario =
        user?.user_metadata?.name || user?.user_metadata?.full_name || user?.email || 'Administrador TI';
      const emailUsuario = user?.email || '';
      const modificadoPorStr = emailUsuario ? `${nomeUsuario} (${emailUsuario})` : nomeUsuario;

      const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (evt) => resolve(evt.target?.result as ArrayBuffer);
        reader.onerror = () => reject(new Error('Falha ao ler o arquivo no navegador.'));
        reader.readAsArrayBuffer(file);
      });

      const wb = XLSX.read(buffer, { type: 'array' });
      const sheetName = wb.Sheets['Base_Completa'] ? 'Base_Completa' : wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      const importedRows = extractSheetRowsWithRealHeader(ws);

      appendImportLog(`Aba "${sheetName}": ${importedRows.length} linhas de dados lidas.`);
      if (importedRows.length === 0) {
        throw new Error('Nenhuma linha válida encontrada na planilha.');
      }

      setImportStatus('grouping');
      setImportProgress(20);
      setImportStep('Consolidando estações e aplicando regras de alerta...');

      const agrupado = new Map<string, AdminRecord>();
      for (const row of importedRows) {
        const host = (
          row['Estação de trabalho'] ||
          row['ESTAÇÃO DE TRABALHO'] ||
          row['ENDEREÇO LÓGICO'] ||
          ''
        )
          .trim()
          .toUpperCase();
        if (!host) continue;

        const usuario = (row['Usuário'] || row['ADMINISTRADORES LOCAIS'] || '').trim();
        const tipoLogin = (row['TIPO DE LOGIN'] || '').trim();
        const grupoLotacao = (row['Grupo de Lotação (Fórmula Automática)'] || '').trim();
        const departamento = (row['Departamento'] || row['DEPARTAMENTO'] || '').trim();
        const vinculoFuncional = (row['Vínculo Funcional (Fórmula Automática)'] || '').trim();
        const cargoOriginal = (row['Cargo Original'] || '').trim();
        const localizacaoEstacao = (row['Localização da estação'] || '').trim();
        const justificativaObs = (row['Justificativa/observações'] || '').trim();

        const atual = agrupado.get(host);
        if (!atual) {
          const rec: AdminRecord = {
            endereco_logico: host,
            administradores: usuario,
            usuario_login: usuario,
            tipo_login: tipoLogin,
            grupo_lotacao: grupoLotacao,
            departamento: departamento || 'Geral',
            vinculo_funcional: vinculoFuncional,
            cargo_original: cargoOriginal,
            localizacao_estacao: localizacaoEstacao,
            justificativa_obs: justificativaObs,
            setor: grupoLotacao || departamento || 'Geral',
            justificativa: justificativaObs,
            alerta: 'OK',
            modificado_por: modificadoPorStr,
            updated_at: new Date().toISOString(),
          };
          rec.alerta = calcularAlertaRecord(rec);
          agrupado.set(host, rec);
        } else {
          const listaAdmins = Array.from(
            new Set(
              `${atual.administradores} | ${usuario}`
                .split('|')
                .map((s) => s.trim())
                .filter(Boolean)
            )
          );
          atual.administradores = listaAdmins.join(' | ');
          atual.usuario_login = atual.administradores;
          if (tipoLogin && !atual.tipo_login?.includes(tipoLogin)) {
            atual.tipo_login = [atual.tipo_login, tipoLogin].filter(Boolean).join(' | ');
          }
          if (justificativaObs && !atual.justificativa_obs?.includes(justificativaObs)) {
            atual.justificativa_obs = [atual.justificativa_obs, justificativaObs].filter(Boolean).join(' | ');
          }
          atual.alerta = calcularAlertaRecord(atual);
        }
      }

      const currentMap = new Map(
        data.map((item) => [item.endereco_logico.trim().toUpperCase(), item])
      );

      const payloadToUpsert: AdminRecord[] = [];
      let added = 0;
      let updated = 0;

      for (const [host, rec] of agrupado.entries()) {
        const existing = currentMap.get(host);
        if (!existing) {
          added++;
          payloadToUpsert.push(rec);
        } else {
          updated++;
          payloadToUpsert.push({
            ...rec,
            id: existing.id,
          });
        }
      }

      appendImportLog(
        `Consolidação concluída: ${payloadToUpsert.length} estações (${added} novas, ${updated} atualizadas).`
      );

      setImportStatus('uploading');
      const batchSize = 300;
      const totalBatches = Math.max(1, Math.ceil(payloadToUpsert.length / batchSize));

      for (let i = 0; i < payloadToUpsert.length; i += batchSize) {
        const loteNum = Math.floor(i / batchSize) + 1;
        const chunk = payloadToUpsert.slice(i, i + batchSize);
        setImportStep(`Enviando lote ${loteNum}/${totalBatches} para o Supabase...`);
        appendImportLog(`Enviando lote ${loteNum}/${totalBatches} (${chunk.length} estações)...`);

        const { error } = await supabase
          .from('administradores_locais')
          .upsert(chunk, { onConflict: 'endereco_logico' });

        if (error) {
          throw new Error(
            `Falha no lote ${loteNum}/${totalBatches}: ${error.message} (código: ${error.code || 'N/A'})`
          );
        }

        const pct = 25 + Math.round(((i + chunk.length) / payloadToUpsert.length) * 70);
        setImportProgress(Math.min(95, pct));
      }

      setImportProgress(100);
      setImportStatus('success');
      setImportStep(`Importação concluída (${added} novas, ${updated} atualizadas).`);
      appendImportLog('Base sincronizada com sucesso. Atualizando painel...');
      await loadData();
    } catch (err: any) {
      const msg = err?.message || JSON.stringify(err) || 'Erro desconhecido na importação.';
      setImportStatus('error');
      setImportError(msg);
      setImportStep('Falha durante a importação.');
      appendImportLog(`ERRO: ${msg}`);
    } finally {
      setImporting(false);
      if (e.target) e.target.value = '';
    }
  };

  const exportarBaseCompletaExcel = () => {
    if (data.length === 0) return alert('Sem dados para exportar.');

    const dataToExport = data.map((item) => ({
      'Estação de trabalho': item.endereco_logico,
      'QTD ADMINS': contarAdmins(item.administradores),
      Usuário: item.administradores,
      'TIPO DE LOGIN': item.tipo_login || '',
      DEPARTAMENTO: item.departamento || '',
      'Vínculo Funcional (Fórmula Automática)': item.vinculo_funcional || '',
      'Cargo Original': item.cargo_original || '',
      'Localização da estação': item.localizacao_estacao || '',
      'Justificativa/observações': item.justificativa_obs || item.justificativa || '',
      ALERTAS: (item.alerta && item.alerta.trim()) || calcularAlertaRecord(item),
      'MODIFICADO POR': item.modificado_por || '',
      'ÚLTIMA ATUALIZAÇÃO': item.updated_at
        ? new Date(item.updated_at).toLocaleString('pt-BR')
        : '',
    }));

    const ws = XLSX.utils.json_to_sheet(dataToExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Base_Completa');
    XLSX.writeFile(wb, `Base_Administradores_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const filteredData = useMemo(() => {
    const q = search.toLowerCase().trim();
    return data.filter((item) => {
      const alertaEfetivo = (item.alerta && item.alerta.trim()) || calcularAlertaRecord(item);
      const matchesSearch =
        !q ||
        item.endereco_logico.toLowerCase().includes(q) ||
        (item.administradores || '').toLowerCase().includes(q) ||
        (item.tipo_login || '').toLowerCase().includes(q) ||
        (item.departamento || '').toLowerCase().includes(q) ||
        (item.vinculo_funcional || '').toLowerCase().includes(q) ||
        (item.cargo_original || '').toLowerCase().includes(q) ||
        (item.localizacao_estacao || '').toLowerCase().includes(q) ||
        (item.justificativa_obs || '').toLowerCase().includes(q) ||
        alertaEfetivo.toLowerCase().includes(q);

      const matchesAlerta = !filterAlerta || alertaEfetivo.toUpperCase() !== 'OK';
      return matchesSearch && matchesAlerta;
    });
  }, [data, search, filterAlerta]);

  return (
    <div className="space-y-6 font-sans text-slate-100">
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-[#1e293b] pb-5">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2">
            <Database className="w-7 h-7 text-blue-400" />
            Auditoria e Gestão de Administradores Locais
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Painel de controle de permissões, estações de trabalho e histórico de alterações.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={() => {
              loadHistorico();
              setIsHistoryModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2 bg-indigo-600/85 text-white rounded-lg hover:bg-indigo-600 text-sm font-medium border border-indigo-500/30"
          >
            <RotateCcw className="w-4 h-4" />
            Desfazer Alteração
          </button>

          <button
            onClick={handleOpenNewModal}
            className="flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-500 text-sm font-medium"
          >
            <Plus className="w-4 h-4" />
            Novo Cadastro
          </button>

          <label
            className={`flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-500 cursor-pointer text-sm font-medium ${
              importing ? 'opacity-50' : ''
            }`}
          >
            <Upload className="w-4 h-4" />
            {importing ? `Importando (${importProgress}%)...` : 'Importar Planilha'}
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileUpload}
              disabled={importing}
              className="hidden"
            />
          </label>

          <button
            onClick={exportarBaseCompletaExcel}
            className="flex items-center gap-2 px-4 py-2 bg-[#1e293b] border border-slate-700 text-slate-200 rounded-lg hover:bg-[#334155] text-sm font-medium"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            Exportar Base (.xlsx)
          </button>

          <button
            onClick={handleDeleteAllBase}
            disabled={deletingAll || data.length === 0}
            className="flex items-center gap-2 px-4 py-2 bg-rose-600/90 text-white rounded-lg hover:bg-rose-600 disabled:opacity-50 text-sm font-medium border border-rose-500/40"
          >
            <Trash2 className="w-4 h-4" />
            {deletingAll ? 'Apagando...' : 'Apagar Toda Base'}
          </button>

          <button
            onClick={loadData}
            title="Recarregar"
            className="p-2 bg-[#0f172a] border border-[#1e293b] rounded-lg text-slate-300 hover:bg-[#1e293b]"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Grade de Cards (Card Único de Usuários Administradores + Estações + Alertas + Departamentos) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-[#0b1329] border border-[#1e293b] p-5 rounded-2xl shadow-lg flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase">Estações</p>
            <p className="text-3xl font-extrabold text-white mt-1">{totalRegistros}</p>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-slate-400 pt-3 border-t border-[#1e293b]">
            <span>{totalAdminsGeral} atribuições</span>
            <Database className="w-4 h-4 text-blue-400" />
          </div>
        </div>

        <div className="bg-[#0b1329] border border-[#1e293b] p-5 rounded-2xl shadow-lg lg:col-span-2 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-400 uppercase">
                Total de Usuários Administradores
              </p>
              <Shield className="w-4 h-4 text-blue-400" />
            </div>
            <div className="flex items-baseline gap-3 mt-1">
              <p className="text-3xl font-extrabold text-white">{totalAdminsCard}</p>
              <span className="text-xs text-slate-400">
                {totalUsuariosPadrao} padrão • {totalGenericosServico} genéricos/serviço
              </span>
            </div>
          </div>

          <div className="mt-4 space-y-2 pt-3 border-t border-[#1e293b]">
            <div className="w-full h-2 bg-[#1e293b] rounded-full overflow-hidden flex">
              <div
                className="h-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${pctPadrao}%` }}
              />
              <div
                className="h-full bg-cyan-400 transition-all duration-300"
                style={{ width: `${pctGenericos}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-emerald-400 font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                Usuários padrão {pctPadrao}%
              </span>
              <span className="text-cyan-400 font-medium flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-cyan-400" />
                Usuários genéricos {pctGenericos}%
              </span>
            </div>
          </div>
        </div>

        <div
          onClick={() => setFilterAlerta(!filterAlerta)}
          className={`p-5 rounded-2xl border cursor-pointer transition-all shadow-lg flex flex-col justify-between ${
            filterAlerta
              ? 'bg-[#0b1329] border-amber-500 ring-2 ring-amber-500/30'
              : 'bg-[#0b1329] border-[#1e293b] hover:border-amber-500/40'
          }`}
        >
          <div>
            <p className="text-xs font-semibold text-amber-400 uppercase">ALERTAS</p>
            <p className="text-3xl font-extrabold text-amber-400 mt-1">{totalAlertas}</p>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-slate-400 pt-3 border-t border-[#1e293b]">
            <span>{filterAlerta ? 'Filtro ativo' : 'Clique para filtrar'}</span>
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
        </div>

        <div className="bg-[#0b1329] border border-[#1e293b] p-5 rounded-2xl shadow-lg flex flex-col justify-between">
          <div>
            <p className="text-xs font-semibold text-slate-400 uppercase">DEPARTAMENTO</p>
            <p className="text-3xl font-extrabold text-white mt-1">{topDepartamentos.length}</p>
          </div>
          <div className="mt-4 flex items-center justify-between text-xs text-slate-400 pt-3 border-t border-[#1e293b]">
            <span>Unidades mapeadas</span>
            <Briefcase className="w-4 h-4 text-purple-400" />
          </div>
        </div>
      </div>

      {/* Gráfico único: Top 10 Departamentos */}
      <div className="bg-[#0b1329] p-6 rounded-2xl border border-[#1e293b] shadow-xl space-y-4">
        <div className="flex items-center gap-3">
          <BarChart3 className="w-5 h-5 text-blue-400" />
          <h2 className="text-base font-bold text-white">Top 10 Departamentos</h2>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          {topDepartamentos.slice(0, 10).map(([dept, count], idx) => {
            const maxVal = topDepartamentos[0]?.[1] || 1;
            const pct = Math.round((count / maxVal) * 100);
            return (
              <div key={dept} className="space-y-1">
                <div className="flex justify-between text-xs font-medium text-slate-300">
                  <span className="truncate pr-2">
                    {idx + 1}. {dept}
                  </span>
                  <span className="font-bold text-blue-400 shrink-0">{count} est.</span>
                </div>
                <div className="w-full bg-[#1e293b] h-2.5 rounded-full overflow-hidden p-0.5">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 bg-[#0b1329] p-4 rounded-2xl border border-[#1e293b] shadow-xl">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por estação, usuário, login, departamento, alerta..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-[#0f172a] border border-[#1e293b] rounded-xl text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      <div className="bg-[#0b1329] border border-[#1e293b] rounded-2xl shadow-xl overflow-hidden">
        <div className="max-h-[600px] overflow-auto relative">
          <table className="w-full text-left text-sm border-collapse min-w-[1220px]">
            <thead className="bg-[#0f172a] text-slate-400 font-semibold uppercase text-xs tracking-wider sticky top-0 z-20 shadow-md">
              <tr className="border-b border-[#1e293b]">
                <th className="p-4">Estação de trabalho</th>
                <th className="p-4 text-center">QTD ADMINS</th>
                <th className="p-4">Usuário</th>
                <th className="p-4">TIPO DE LOGIN</th>
                <th className="p-4">DEPARTAMENTO</th>
                <th className="p-4">Vínculo Funcional</th>
                <th className="p-4">Cargo Original</th>
                <th className="p-4">Localização</th>
                <th className="p-4">Justificativa / Obs.</th>
                <th className="p-4">ALERTAS</th>
                <th className="p-4">MODIFICADO POR / ÚLTIMA ATUALIZAÇÃO</th>
                <th className="p-4 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e293b]">
              {loading ? (
                <tr>
                  <td colSpan={12} className="p-8 text-center text-slate-400">
                    Carregando dados...
                  </td>
                </tr>
              ) : filteredData.length === 0 ? (
                <tr>
                  <td colSpan={12} className="p-8 text-center text-slate-400">
                    Nenhum registro encontrado.
                  </td>
                </tr>
              ) : (
                filteredData.map((item) => {
                  const alertaEfetivo = (item.alerta && item.alerta.trim()) || calcularAlertaRecord(item);
                  const isOk = alertaEfetivo.toUpperCase() === 'OK';
                  return (
                    <tr key={item.id || item.endereco_logico} className="hover:bg-[#111c38] transition-colors">
                      <td className="p-4 font-mono font-bold text-white">{item.endereco_logico}</td>
                      <td className="p-4 text-center font-bold text-blue-400">
                        {contarAdmins(item.administradores)}
                      </td>
                      <td className="p-4 text-slate-200 max-w-xs break-words">{item.administradores}</td>
                      <td className="p-4 text-xs text-slate-300">{item.tipo_login || '-'}</td>
                      <td className="p-4 text-xs font-semibold text-slate-200">{item.departamento || '-'}</td>
                      <td className="p-4 text-xs text-slate-300">{item.vinculo_funcional || '-'}</td>
                      <td className="p-4 text-xs text-slate-300">{item.cargo_original || '-'}</td>
                      <td className="p-4 text-xs text-slate-300">{item.localizacao_estacao || '-'}</td>
                      <td className="p-4 text-xs text-slate-300 max-w-xs break-words">
                        {item.justificativa_obs || item.justificativa || '-'}
                      </td>
                      <td className="p-4 text-xs">
                        <span
                          className={`px-2 py-0.5 rounded border whitespace-nowrap ${
                            isOk
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          }`}
                        >
                          {alertaEfetivo}
                        </span>
                      </td>
                      <td className="p-4 text-xs text-slate-400">
                        <div className="flex items-center gap-1 font-medium text-slate-200">
                          <User className="w-3 h-3 text-blue-400" />
                          {item.modificado_por || 'Sistema'}
                        </div>
                        <div className="flex items-center gap-1 text-[11px] text-slate-500 mt-1">
                          <Clock className="w-3 h-3" />
                          {item.updated_at ? new Date(item.updated_at).toLocaleString('pt-BR') : '-'}
                        </div>
                      </td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => handleOpenEditModal(item)}
                            title="Editar"
                            className="p-1.5 bg-blue-500/10 text-blue-400 rounded-lg hover:bg-blue-500/20 border border-blue-500/20"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() =>
                              item.id &&
                              handleDeleteRecord(item.id, item.endereco_logico, item.administradores)
                            }
                            title="Excluir"
                            className="p-1.5 bg-rose-500/10 text-rose-400 rounded-lg hover:bg-rose-500/20 border border-rose-500/20"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {importModalOpen && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
          <div className="bg-[#0b1329] border border-[#1e293b] rounded-2xl w-full max-w-xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#1e293b] pb-3">
              <div className="flex items-center gap-2">
                {importStatus === 'error' ? (
                  <AlertTriangle className="w-5 h-5 text-rose-400" />
                ) : importStatus === 'success' ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                ) : (
                  <RefreshCw className="w-5 h-5 text-blue-400 animate-spin" />
                )}
                <h3 className="text-base font-bold text-white">Processo de Importação</h3>
              </div>
              <button
                onClick={() => setImportModalOpen(false)}
                disabled={importing}
                className="text-slate-400 hover:text-white disabled:opacity-40"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300 font-medium">{importStep}</span>
                <span className="font-mono font-bold text-cyan-400">{importProgress}%</span>
              </div>
              <div className="w-full h-3 bg-[#0f172a] rounded-full overflow-hidden border border-[#1e293b]">
                <div
                  className={`h-full transition-all duration-300 ${
                    importStatus === 'error'
                      ? 'bg-rose-500'
                      : importStatus === 'success'
                        ? 'bg-emerald-500'
                        : 'bg-gradient-to-r from-blue-600 to-cyan-400'
                  }`}
                  style={{ width: `${importProgress}%` }}
                />
              </div>
            </div>

            {importError && (
              <div className="bg-rose-950/70 border border-rose-500/40 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-rose-300 uppercase">Erro detectado</span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(importError)}
                    className="text-xs text-rose-200 hover:text-white flex items-center gap-1"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copiar erro
                  </button>
                </div>
                <p className="text-xs font-mono text-rose-200 break-words">{importError}</p>
              </div>
            )}

            <div className="bg-[#070d1d] border border-[#1e293b] rounded-xl p-3 max-h-52 overflow-y-auto font-mono text-[11px] space-y-1">
              {importLogs.map((log, i) => (
                <div key={i} className={log.includes('ERRO:') ? 'text-rose-300' : 'text-slate-300'}>
                  {log}
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setImportModalOpen(false)}
                disabled={importing}
                className="px-4 py-2 bg-[#1e293b] hover:bg-[#334155] disabled:opacity-50 rounded-lg text-xs font-semibold text-white"
              >
                {importing ? 'Aguarde...' : 'Fechar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {isModalOpen && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-[#0b1329] border border-[#1e293b] rounded-2xl w-full max-w-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#1e293b] pb-3">
              <h3 className="text-base font-bold text-white">
                {isEditing ? 'Editar Estação' : 'Novo Cadastro'}
              </h3>
              <button onClick={() => setIsModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveRecord} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-400 block mb-1">Estação de trabalho</label>
                <input
                  value={currentRecord.endereco_logico || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, endereco_logico: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">Usuário / Administradores</label>
                <input
                  value={currentRecord.administradores || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, administradores: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">TIPO DE LOGIN</label>
                <select
                  value={currentRecord.tipo_login || 'USUÁRIO PADRÃO'}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, tipo_login: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                >
                  <option value="USUÁRIO PADRÃO">USUÁRIO PADRÃO</option>
                  <option value="LOGIN GENÉRICO / GRUPO DE USUÁRIOS">LOGIN GENÉRICO / GRUPO DE USUÁRIOS</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400 block mb-1">DEPARTAMENTO</label>
                <input
                  value={currentRecord.departamento || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, departamento: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">Vínculo Funcional</label>
                <input
                  value={currentRecord.vinculo_funcional || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, vinculo_funcional: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">Cargo Original</label>
                <input
                  value={currentRecord.cargo_original || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, cargo_original: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">Localização da estação</label>
                <input
                  value={currentRecord.localizacao_estacao || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, localizacao_estacao: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">Justificativa / observações</label>
                <input
                  value={currentRecord.justificativa_obs || ''}
                  onChange={(e) => setCurrentRecord({ ...currentRecord, justificativa_obs: e.target.value })}
                  className="w-full h-9 px-3 bg-[#0f172a] border border-[#1e293b] rounded-lg text-white"
                />
              </div>
              <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="px-4 py-2 bg-slate-800 rounded-lg text-slate-200"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 rounded-lg text-white font-semibold"
                >
                  Salvar
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isHistoryModalOpen && (
        <div className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4">
          <div className="bg-[#0b1329] border border-[#1e293b] rounded-2xl w-full max-w-2xl p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[#1e293b] pb-3">
              <h3 className="text-base font-bold text-white">Histórico de Alterações</h3>
              <button onClick={() => setIsHistoryModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {historico.map((h) => {
                const canRevert =
                  h.tipo_acao !== 'LIMPEZA TOTAL' &&
                  h.tipo_acao !== 'REVERSÃO' &&
                  h.endereco_logico !== 'BASE_COMPLETA';
                return (
                  <div
                    key={h.id}
                    className="p-3 bg-[#0f172a] border border-[#1e293b] rounded-xl flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-mono font-bold text-white">{h.endereco_logico}</div>
                      <div className="text-slate-400">
                        {h.tipo_acao} • {h.administradores_antigos} → {h.administradores_novos}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {h.modificado_por} • {h.updated_at ? new Date(h.updated_at).toLocaleString('pt-BR') : ''}
                      </div>
                    </div>
                    {canRevert && (
                      <button
                        disabled={revertingId === h.id}
                        onClick={() => handleDesfazerAlteracao(h)}
                        className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 rounded-lg text-white font-medium shrink-0"
                      >
                        {revertingId === h.id ? 'Revertendo...' : 'Reverter'}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
