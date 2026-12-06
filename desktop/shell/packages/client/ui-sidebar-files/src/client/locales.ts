/**
 * `sidebarFiles` namespace dictionaries, and the namespace's declaration.
 *
 * The failure lines name what the tree could not list, one code each, because a
 * directory that is gone, one outside the workspace, and a path that is not a
 * directory each suggest a different next step.
 *
 * The namespace merge lives with its key set so that any module naming
 * `TranslateNS<'sidebarFiles'>` or `PropsLocale<'sidebarFiles'>` needs only this
 * file, whichever entry a program loads first.
 */
import type {} from '@deepseek-ai/dsh-client-ui-slots'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** File-tree type name, guide entry, row states, and failure lines. */
    sidebarFiles: SidebarFilesKey
  }
}

/** Simplified Chinese dictionary and key-set source of truth. */
export const zh = {
  'shortcut.noSession': '请先选择会话',
  'type.label': '文件',
  'guide.title': '工作区文件',
  'guide.description': '浏览会话工作区的文件',
  loading: '正在读取…',
  empty: '空目录',
  truncated: '条目太多，只显示了一部分。',
  noWorkspace: '这个会话没有工作区目录。',
  reload: '重新读取',
  autoRefresh: '自动刷新',
  'autoRefresh.enable': '开启自动刷新',
  'autoRefresh.disable': '关闭自动刷新',
  'entry.other': '这不是文件或目录，没法打开。',
  'mention.named': '把“{name}”引用到输入栏',
  'mention.blocked': '当前无法引用到输入栏',
  'mention.unsupported': '这个路径无法引用到输入栏',
  'manage.menu': '管理“{name}”',
  'manage.newFile': '新建文件',
  'manage.newFolder': '新建文件夹',
  'manage.name': '名称',
  'manage.save': '保存',
  'manage.cancel': '取消',
  'manage.rename': '重命名',
  'manage.delete': '删除',
  'manage.confirmDelete': '确认删除',
  'manage.here': '在此新建',
  'manage.atRoot': '改到根目录',
  'manage.inRoot': '在工作区根目录新建',
  'manage.inFolder': '在“{name}”中新建',
  'manage.renaming': '把“{name}”改名为',
  'manage.invalidName': '名称不能包含 \\ / : * ? " < > |，也不能是 . 或 ..',
  'manage.exists': '已经有同名的文件或文件夹',
  'manage.outside': '只能管理工作区里的文件',
  'manage.missing': '原位置已经不在了',
  'manage.refused': '这个位置不允许修改',
  'manage.failed': '没有完成操作',
  'error.notFound': '这个目录不在了。可能已被移动或删除。',
  'error.outsideWorkspace': '这个目录在工作区之外，侧栏不会读取它。',
  'error.notDirectory': '这不是一个目录。',
  'error.unavailable': '读取失败：{message}',
} satisfies Record<string, string>

/** Files dictionary key union. */
export type SidebarFilesKey = keyof typeof zh

/** English dictionary, checked against the Chinese key set. */
export const en = {
  'shortcut.noSession': 'Select a session first',
  'type.label': 'Files',
  'guide.title': 'Workspace files',
  'guide.description': 'Browse files in this session\'s workspace',
  loading: 'Reading…',
  empty: 'Empty directory',
  truncated: 'Too many entries, showing only some of them.',
  noWorkspace: 'This session has no workspace directory.',
  reload: 'Reload',
  autoRefresh: 'Auto refresh',
  'autoRefresh.enable': 'Enable auto refresh',
  'autoRefresh.disable': 'Disable auto refresh',
  'entry.other': 'Not a file or a directory, so it cannot be opened.',
  'mention.named': 'Mention “{name}” in the input',
  'mention.blocked': 'This cannot be mentioned in the input right now',
  'mention.unsupported': 'This path cannot be mentioned in the input',
  'manage.menu': 'Manage “{name}”',
  'manage.newFile': 'New file',
  'manage.newFolder': 'New folder',
  'manage.name': 'Name',
  'manage.save': 'Save',
  'manage.cancel': 'Cancel',
  'manage.rename': 'Rename',
  'manage.delete': 'Delete',
  'manage.confirmDelete': 'Confirm delete',
  'manage.here': 'New here',
  'manage.atRoot': 'Use workspace root',
  'manage.inRoot': 'Create in the workspace root',
  'manage.inFolder': 'Create in “{name}”',
  'manage.renaming': 'Rename “{name}” to',
  'manage.invalidName': 'A name cannot contain \\ / : * ? " < > |, or be . or ..',
  'manage.exists': 'A file or folder with that name already exists',
  'manage.outside': 'Only files inside the workspace can be changed',
  'manage.missing': 'That item is already gone',
  'manage.refused': 'That location cannot be changed',
  'manage.failed': 'Could not finish that change',
  'error.notFound': 'That directory is gone. It may have been moved or deleted.',
  'error.outsideWorkspace': 'That directory is outside the workspace, so the sidebar will not read it.',
  'error.notDirectory': 'That is not a directory.',
  'error.unavailable': 'Read failed: {message}',
} satisfies Record<SidebarFilesKey, string>
