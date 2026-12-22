import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { X, Save, AlertTriangle } from 'lucide-react';

type FamiliaSoftware = 'SINGLE_POOL' | 'ALL_APPS' | 'ACROBAT' | 'OUTROS';

interface SoftwareFormState {
  nome: string;
  qtd_contratada: number;
  familia: FamiliaSoftware;
  tipo_adobe: 'SINGLE' | 'ALL_APPS' | 'ACROBAT' | null;
}

const INITIAL_FORM: SoftwareFormState = {
  nome: '',
  qtd_contratada: 0,
  familia: 'SINGLE_POOL',
  tipo_adobe: 'SINGLE',
};

function mapTipoAdobe(familia: FamiliaSoftware): SoftwareFormState['tipo_adobe'] {
  if (familia === 'SINGLE_POOL') return 'SINGLE';
  if (familia === 'ALL_APPS') return 'ALL_APPS';
  if (familia === 'ACROBAT') return 'ACROBAT';
  return null;
}

export function SoftwareManagement({ initialData, onClose, onRefresh }: any) {
  const [form, setForm] = useState<SoftwareFormState>(INITIAL_FORM);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    if (initialData) {
      const familia: FamiliaSoftware = initialData.familia || 'OUTROS';
      setForm({
        nome: initialData.nome || '',
        qtd_contratada: Number(initialData.qtd_contratada || 0),
        familia,
        tipo_adobe: initialData.tipo_adobe || mapTipoAdobe(familia),
      });
    } else {
      setForm(INITIAL_FORM);
    }
  }, [initialData]);

  async function handleSave(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setErrorMsg(null);

    const nomeLimpo = form.nome.trim();
    if (!nomeLimpo) {
      setErrorMsg('Nome obrigatório.');
      return;
    }

    setSaving(true);
    try {
      const isAdobe = form.familia !== 'OUTROS';
      const payload = {
        nome: nomeLimpo,
        qtd_contratada: Math.max(0, Number(form.qtd_contratada) || 0),
        familia: form.familia,
        tipo_adobe: isAdobe ? mapTipoAdobe(form.familia) : null,
        is_adobe: isAdobe,
      };

      const query = initialData?.id
        ? supabase.from('softwares').update(payload).eq('id', initialData.id)
        : supabase.from('softwares').insert(payload);

      const { error } = await query;
      if (error) {
        setErrorMsg(`Erro ao salvar em softwares: ${error.message} (código ${error.code || 'RLS'})`);
        return;
      }

      await Promise.resolve(onRefresh?.());
      onClose?.();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Erro inesperado ao salvar software.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 bg-black/80 z-[100] flex items-center justify-center p-4">
      <div className="bg-[#001E33] border border-[#1e293b] rounded-xl w-full max-w-[450px] p-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-white font-bold text-base">
            {initialData ? 'Editar Software' : 'Cadastrar Software'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="text-white/80 hover:text-white cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label className="block text-[11px] uppercase text-slate-400 mb-1">Nome</label>
            <input
              value={form.nome}
              onChange={(e) => setForm({ ...form, nome: e.target.value })}
              placeholder="Ex: AutoCAD ou Pool Single Apps - 225"
              className="w-full bg-[#00121E] border border-[#1e293b] rounded p-2.5 text-white text-sm focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div>
            <label className="block text-[11px] uppercase text-slate-400 mb-1">
              Quantidade contratada
            </label>
            <input
              type="number"
              min={0}
              value={form.qtd_contratada}
              onChange={(e) => setForm({ ...form, qtd_contratada: Number(e.target.value) })}
              placeholder="Qtd contratada"
              className="w-full bg-[#00121E] border border-[#1e293b] rounded p-2.5 text-white text-sm focus:outline-none focus:border-[#D4AF37]"
            />
            <p className="text-[10px] text-[#64748b] mt-1">
              Use 0 para app filho (Photoshop) e &gt;0 para balde (225, 202, 10).
            </p>
          </div>

          <div>
            <label className="block text-[11px] uppercase text-slate-400 mb-1">Família</label>
            <select
              value={form.familia}
              onChange={(e) => {
                const familia = e.target.value as FamiliaSoftware;
                setForm({
                  ...form,
                  familia,
                  tipo_adobe: mapTipoAdobe(familia),
                });
              }}
              className="w-full bg-[#00121E] border border-[#1e293b] rounded p-2.5 text-white text-sm focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="SINGLE_POOL">SINGLE_POOL - Balde 225</option>
              <option value="ALL_APPS">ALL_APPS - Todos os Apps</option>
              <option value="ACROBAT">ACROBAT</option>
              <option value="OUTROS">OUTROS - AutoCAD, Revit</option>
            </select>
          </div>

          {errorMsg && (
            <div className="bg-rose-950/60 border border-rose-500/40 rounded-lg p-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full bg-[#D4AF37] hover:bg-[#e5c24a] disabled:opacity-50 text-black font-bold p-3 rounded-lg flex items-center justify-center gap-2 text-sm cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Salvando...' : initialData ? 'Salvar Edição' : 'Cadastrar'}
          </button>
        </form>
      </div>
    </div>
  );
}
