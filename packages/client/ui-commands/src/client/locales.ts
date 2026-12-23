/**
 * `command` namespace dictionaries: the composer menu's section headings,
 * the client face (title, description, claim token) of the built-in Host
 * commands whose catalog descriptors carry English text only, and the
 * popupSelect shell's copy.
 */

import { builtinCommandTokens } from '@deepseek-ai/dsh-commands/builtin'

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'section.add': '添加',
  'section.commands': '指令',
  'label.compact': '压缩',
  'label.permission': '权限',
  'label.export': '下载日志',
  'description.compact': '压缩以上对话内容',
  'description.permission': '切换权限预设（沙箱模式与审批策略）',
  'description.export': '将当前会话内容导出为 ZIP',
  'token.compact': builtinCommandTokens.zh.compact,
  'token.permission': builtinCommandTokens.zh.permission,
  'token.export': builtinCommandTokens.zh.export,
  'search.placeholder': '搜索…',
  'search.aria': '筛选选项',
  'status.loading': '正在加载选项…',
  'status.applying': '正在应用…',
  'status.empty': '无选项',
  'overlay.aria': '/{command} 选项',
  'listbox.aria': '/{command} 匹配项',
  'notice.attachmentsUnsupported': '/{command} 不接受附件，请先移除附件',
} satisfies Record<string, string>

/** The command namespace key union. */
export type CommandKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'section.add': 'Add',
  'section.commands': 'Commands',
  'label.compact': 'Compact',
  'label.permission': 'Permission',
  'label.export': 'Export',
  'description.compact': 'Compact older conversation history',
  'description.permission': 'Switch the permission preset (sandbox mode + approval policy)',
  'description.export': 'Download this Session log as a ZIP archive',
  'token.compact': builtinCommandTokens.en.compact,
  'token.permission': builtinCommandTokens.en.permission,
  'token.export': builtinCommandTokens.en.export,
  'search.placeholder': 'Search…',
  'search.aria': 'Filter options',
  'status.loading': 'Loading options…',
  'status.applying': 'Applying…',
  'status.empty': 'No options',
  'overlay.aria': '/{command} options',
  'listbox.aria': '/{command} matches',
  'notice.attachmentsUnsupported': '/{command} does not accept attachments; remove them first',
} satisfies Record<CommandKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'section.add': '追加',
  'section.commands': 'コマンド',
  'label.compact': '圧縮',
  'label.permission': '権限',
  'label.export': 'エクスポート',
  'description.compact': '古い会話履歴を圧縮',
  'description.permission': '権限プリセットを切り替える (サンドボックスモード + 承認ポリシー)',
  'description.export': 'このセッションログを ZIP アーカイブとしてダウンロード',
  'token.compact': 'compact',
  'token.permission': 'permission',
  'token.export': 'export',
  'search.placeholder': '検索…',
  'search.aria': 'オプションを絞り込む',
  'status.loading': 'オプションを読み込み中…',
  'status.applying': '適用中…',
  'status.empty': 'オプションなし',
  'overlay.aria': '/{command} のオプション',
  'listbox.aria': '/{command} の一致項目',
  'notice.attachmentsUnsupported': '/{command} は添付ファイルを受け付けません。先に削除してください',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'section.add': 'Añadir',
  'section.commands': 'Comandos',
  'label.compact': 'Compacto',
  'label.permission': 'Permiso',
  'label.export': 'Exportar',
  'description.compact': 'Historial de conversaciones antiguo compacto',
  'description.permission': 'Cambiar el ajuste preestablecido de permisos (modo sandbox + política de aprobación)',
  'description.export': 'Descargue este registro de sesión como un archivo ZIP',
  'token.compact': 'compacto',
  'token.permission': 'permiso',
  'token.export': 'exportar',
  'search.placeholder': 'Buscar…',
  'search.aria': 'Opciones de filtro',
  'status.loading': 'Cargando opciones…',
  'status.applying': 'Aplicando…',
  'status.empty': 'Sin opciones',
  'overlay.aria': 'Opciones de /{command}',
  'listbox.aria': '/{command} coincidencias',
  'notice.attachmentsUnsupported': '/{command} no acepta archivos adjuntos; eliminarlos primero',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'section.add': 'Ajouter',
  'section.commands': 'Commandes',
  'label.compact': 'Compacte',
  'label.permission': 'Autorisation',
  'label.export': 'Exporter',
  'description.compact': 'Compacter l’historique des conversations anciennes',
  'description.permission': "Changer le préréglage d'autorisation (mode sandbox + politique d'approbation)",
  'description.export': "Téléchargez ce journal de session sous forme d'archive ZIP",
  'token.compact': 'compacte',
  'token.permission': 'autorisation',
  'token.export': 'exporter',
  'search.placeholder': 'Rechercher…',
  'search.aria': 'Options de filtrage',
  'status.loading': 'Options de chargement…',
  'status.applying': 'Application…',
  'status.empty': 'Aucune option',
  'overlay.aria': 'Options /{command}',
  'listbox.aria': '/{command} correspondances',
  'notice.attachmentsUnsupported': "/{command} n'accepte pas les pièces jointes ; retirez-les d'abord",
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'section.add': 'Hinzufügen',
  'section.commands': 'Befehle',
  'label.compact': 'Kompakt',
  'label.permission': 'Erlaubnis',
  'label.export': 'Exportieren',
  'description.compact': 'Kompakter älterer Gesprächsverlauf',
  'description.permission': 'Ändern Sie die Berechtigungsvoreinstellung (Sandbox-Modus + Genehmigungsrichtlinie).',
  'description.export': 'Laden Sie dieses Sitzungsprotokoll als ZIP-Archiv herunter',
  'token.compact': 'kompakt',
  'token.permission': 'Erlaubnis',
  'token.export': 'exportieren',
  'search.placeholder': 'Suchen…',
  'search.aria': 'Filteroptionen',
  'status.loading': 'Ladeoptionen…',
  'status.applying': 'Wird angewendet…',
  'status.empty': 'Keine Optionen',
  'overlay.aria': '/{command}-Optionen',
  'listbox.aria': '/{command} stimmt überein',
  'notice.attachmentsUnsupported': '/{command} akzeptiert keine Anhänge; Entfernen Sie sie zuerst',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'section.add': 'Добавить',
  'section.commands': 'Команды',
  'label.compact': 'Компактный',
  'label.permission': 'Разрешение',
  'label.export': 'Экспорт',
  'description.compact': 'Сжать старую историю разговоров',
  'description.permission': 'Переключение настроек разрешений (режим песочницы + политика утверждения)',
  'description.export': 'Загрузите этот журнал сеанса в виде ZIP-архива.',
  'token.compact': 'компактный',
  'token.permission': 'разрешение',
  'token.export': 'экспорт',
  'search.placeholder': 'Искать…',
  'search.aria': 'Параметры фильтра',
  'status.loading': 'Загрузка параметров…',
  'status.applying': 'Применение…',
  'status.empty': 'Нет вариантов',
  'overlay.aria': 'Опции /{command}',
  'listbox.aria': '/{command} совпадений',
  'notice.attachmentsUnsupported': '/{command} не принимает вложения; сначала удали их',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'section.add': 'Adicionar',
  'section.commands': 'Comandos',
  'label.compact': 'Compacto',
  'label.permission': 'Permissão',
  'label.export': 'Exportar',
  'description.compact': 'Histórico compacto de conversas antigas',
  'description.permission': 'Alterar a predefinição de permissão (modo sandbox + política de aprovação)',
  'description.export': 'Baixe este log de sessão como um arquivo ZIP',
  'token.compact': 'compacto',
  'token.permission': 'permissão',
  'token.export': 'exportar',
  'search.placeholder': 'Pesquisar…',
  'search.aria': 'Opções de filtro',
  'status.loading': 'Carregando opções…',
  'status.applying': 'Aplicando…',
  'status.empty': 'Sem opções',
  'overlay.aria': '/{command} opções',
  'listbox.aria': '/{command} correspondências',
  'notice.attachmentsUnsupported': '/{command} não aceita anexos; remova-os primeiro',
} satisfies Record<keyof typeof en, string>
