import { promises as fs } from 'node:fs'
import path from 'node:path'
import picomatch from 'picomatch'
import ts from 'typescript'
import type { ResolvedElectronRPCOptions } from '../types/options.js'

export interface ServiceExport {
  name: string
  kind: 'function' | 'class'
}

export interface ScannedClass {
  name: string
  properties: Set<string>
  private: Set<string>
}

export interface ServiceMetadata {
  name: string
  absolutePath: string
  exports: ServiceExport[]
}

export interface ServiceScanResult {
  services: ServiceMetadata[]
  classes: Map<string, ScannedClass>
}

export async function scanServices(directory: string, options: ResolvedElectronRPCOptions): Promise<ServiceScanResult> {
  const stat = await fs.stat(directory).catch(() => undefined)
  if (!stat?.isDirectory()) throw new Error(`[electron-main-rpc] Service directory does not exist: ${directory}`)
  const files = await collect(directory)
  const included = picomatch(options.include)
  const excluded = picomatch(options.exclude)
  const services: ServiceMetadata[] = []
  const classes = new Map<string, ScannedClass>()

  for (const absolutePath of files.sort((a, b) => a.localeCompare(b))) {
    const relative = normalize(path.relative(directory, absolutePath))
    if (!included(relative) || excluded(relative)) continue
    const source = await fs.readFile(absolutePath, 'utf8')
    const sourceFile = ts.createSourceFile(absolutePath, source, ts.ScriptTarget.Latest, true, scriptKind(absolutePath))
    const syntaxErrors = (sourceFile as ts.SourceFile & { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? []
    if (syntaxErrors.length) {
      const diagnostic = syntaxErrors[0]!
      const position = diagnostic.start === undefined ? undefined : sourceFile.getLineAndCharacterOfPosition(diagnostic.start)
      throw new Error(`[electron-main-rpc] Syntax error in ${absolutePath}${position ? `:${position.line + 1}:${position.character + 1}` : ''}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`)
    }
    const name = serviceName(relative)
    const exports = readExports(sourceFile, absolutePath)
    readClasses(sourceFile).forEach(definition => {
      const collision = classes.get(definition.name)
      if (collision) throw new Error(`[electron-main-rpc] Duplicate class name ${definition.name} would make private-property policies ambiguous`)
      classes.set(definition.name, definition)
    })
    services.push({ name, absolutePath, exports })
  }
  return { services, classes }
}

export function serviceName(relativePath: string): string {
  return normalize(relativePath).replace(/\.(?:[cm]?ts|[cm]?js)$/i, '').replace(/\/index$/i, '')
}

function readExports(sourceFile: ts.SourceFile, file: string): ServiceExport[] {
  const exports = new Map<string, ServiceExport>()
  for (const statement of sourceFile.statements) {
    if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      throw new Error(`[electron-main-rpc] Default exports are not RPC services (${file}); use named exports`)
    }
    if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) continue
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      exports.set(statement.name.text, { name: statement.name.text, kind: 'function' })
    } else if (ts.isClassDeclaration(statement) && statement.name) {
      if (hasModifier(statement, ts.SyntaxKind.AbstractKeyword)) throw new Error(`[electron-main-rpc] Abstract class ${statement.name.text} cannot be constructed remotely`)
      exports.set(statement.name.text, { name: statement.name.text, kind: 'class' })
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue
        if (declaration.initializer && (ts.isArrowFunction(declaration.initializer) || ts.isFunctionExpression(declaration.initializer))) {
          exports.set(declaration.name.text, { name: declaration.name.text, kind: 'function' })
        }
      }
    }
  }
  return [...exports.values()].sort((a, b) => a.name.localeCompare(b.name))
}

function readClasses(sourceFile: ts.SourceFile): ScannedClass[] {
  const classes: ScannedClass[] = []
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node) && node.name) {
      const properties = new Set<string>()
      const privateNames = new Set<string>()
      for (const member of node.members) {
        if ((ts.isPropertyDeclaration(member) || ts.isMethodDeclaration(member) || ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) && member.name) {
          const name = propertyName(member.name)
          if (!name) continue
          if (isPrivate(member)) privateNames.add(name)
          else properties.add(name)
        }
        if (ts.isConstructorDeclaration(node)) {
          // Handled below for TypeScript parameter properties.
        }
        if (ts.isConstructorDeclaration(member)) {
          for (const parameter of member.parameters) {
            if (ts.isIdentifier(parameter.name) && isPrivate(parameter)) privateNames.add(parameter.name.text)
            else if (ts.isIdentifier(parameter.name) && hasVisibility(parameter)) properties.add(parameter.name.text)
          }
        }
      }
      classes.push({ name: node.name.text, properties, private: privateNames })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return classes
}

function isPrivate(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.PrivateKeyword) || hasModifier(node, ts.SyntaxKind.ProtectedKeyword)
}

function hasVisibility(node: ts.Node): boolean {
  return hasModifier(node, ts.SyntaxKind.PublicKeyword)
    || hasModifier(node, ts.SyntaxKind.PrivateKeyword)
    || hasModifier(node, ts.SyntaxKind.ProtectedKeyword)
    || hasModifier(node, ts.SyntaxKind.ReadonlyKeyword)
}

function propertyName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text
  return undefined
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return !!ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some(modifier => modifier.kind === kind)
}

async function collect(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  const result: string[] = []
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name)
    if (entry.isDirectory()) result.push(...await collect(absolute))
    else if (entry.isFile()) result.push(absolute)
  }
  return result
}

function scriptKind(file: string): ts.ScriptKind {
  if (/\.[cm]?js$/i.test(file)) return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

function normalize(value: string): string {
  return value.split(path.sep).join('/')
}
