import * as assert from 'node:assert/strict';
import * as vscode from 'vscode';

interface DocumentSymbolInfo {
    name: string;
    kind: vscode.SymbolKind;
    range: string;
    selectionRange: string;
}

const fixtures = vscode.workspace.workspaceFolders![0]!.uri;
const tmp = vscode.Uri.joinPath(fixtures, 'tmp');

function open(file: string): Thenable<vscode.TextDocument> {
    return vscode.workspace.openTextDocument(vscode.Uri.joinPath(fixtures, file));
}

// The position of `word` in the first line that contains `line`, searching from
// where `line` starts.
function at(document: vscode.TextDocument, line: string, word: string): vscode.Position {
    for (let i = 0; i < document.lineCount; i++) {
        const text = document.lineAt(i).text;
        const lineStart = text.indexOf(line);
        if (lineStart >= 0) {
            const wordStart = text.indexOf(word, lineStart);
            assert.ok(wordStart >= 0, `"${word}" not found in "${text}"`);
            return new vscode.Position(i, wordStart);
        }
    }
    assert.fail(`no line contains "${line}"`);
}

function locationToString(location: vscode.Location): string {
    const start = location.range.start;
    const end = location.range.end;
    return `${vscode.workspace.asRelativePath(location.uri, false)}:${start.line + 1}:${start.character + 1}-${end.line + 1}:${end.character + 1}`;
}

function show(locations: vscode.Location[]): string[] {
    return locations
        .map((location) => locationToString(location))
        .sort();
}

function listSymbols(symbols: vscode.DocumentSymbol[] | undefined): DocumentSymbolInfo[] | undefined {
    return symbols
        ?.map(({ name, kind, range, selectionRange }) => {
            return {
                name,
                kind,
                range: rangeToString(range),
                selectionRange: rangeToString(selectionRange),
            };
        });
}

async function definitions(document: vscode.TextDocument, position: vscode.Position): Promise<string[]> {
    return show(await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, position));
}

async function references(document: vscode.TextDocument, position: vscode.Position): Promise<string[]> {
    return show(await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position));
}

async function documentSymbols(document: vscode.TextDocument): Promise<DocumentSymbolInfo[] | undefined> {
    return listSymbols(await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri));
}

// File watcher and document change events arrive asynchronously, so retry
// until the index has caught up.
async function eventually(check: () => Promise<void>): Promise<void> {
    const deadline = Date.now() + 10000;
    for (;;) {
        try {
            return await check();
        } catch (error) {
            if (Date.now() > deadline) {
                throw error;
            }
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

suiteSetup(async () => {
    await vscode.extensions.getExtension('lysnikolaou.pegen-peg')!.activate();
});

suite('Go to Definition', () => {
    test('finds a rule defined in the same file', async () => {
        const main = await open('main.gram');
        assert.deepEqual(await definitions(main, at(main, 'start[', 'statements')), ['main.gram:9:1-9:11']);
    });

    test('finds a rule from its definition', async () => {
        const main = await open('main.gram');
        assert.deepEqual(await definitions(main, at(main, 'statements[', 'statements')), ['main.gram:9:1-9:11']);
    });

    test('finds a rule defined in an included file', async () => {
        const main = await open('main.gram');
        assert.deepEqual(await definitions(main, at(main, '| assignment', 'assignment')), [
            'lib/expressions.gram:3:1-3:11',
        ]);
    });

    test('finds a rule defined in a file that includes this one', async () => {
        const atoms = await open('lib/atoms.gram');
        assert.deepEqual(await definitions(atoms, at(atoms, 'a=expression', 'expression')), [
            'lib/expressions.gram:7:1-7:11',
        ]);
    });

    test('follows includes across several files', async () => {
        const main = await open('main.gram');
        assert.deepEqual(await definitions(main, at(main, "| atom ';'", 'atom')), ['lib/atoms.gram:1:1-1:5']);
    });

    test('does not mix up grammars that are not connected by includes', async () => {
        const main = await open('main.gram');
        const other = await open('other.gram');
        assert.deepEqual(await definitions(other, at(other, 'start:', 'statement')), ['other.gram:6:1-6:10']);
        assert.deepEqual(await definitions(main, at(main, 'a=statement+', 'statement')), ['main.gram:10:1-10:10']);
    });

    test('finds nothing for tokens', async () => {
        const main = await open('main.gram');
        assert.deepEqual(await definitions(main, at(main, 'e=expression', 'NEWLINE')), []);
    });

    test('finds nothing for words in comments, strings, actions and directives', async () => {
        const main = await open('main.gram');
        const expressions = await open('lib/expressions.gram');
        assert.deepEqual(await definitions(main, at(main, '# A grammar', 'statement')), []);
        assert.deepEqual(await definitions(main, at(main, 'static int', 'statement')), []);
        assert.deepEqual(await definitions(expressions, at(expressions, '"expression"', 'expression')), []);
        assert.deepEqual(await definitions(expressions, at(expressions, '_PyAST_Assign', 'b, ')), []);
    });
});

suite('Find All References', () => {
    test('finds every use of a rule across included files', async () => {
        const expressions = await open('lib/expressions.gram');
        assert.deepEqual(await references(expressions, at(expressions, 'expression[', 'expression')), [
            'lib/atoms.gram:3:13-3:23',
            'lib/expressions.gram:11:25-11:35',
            'lib/expressions.gram:11:9-11:19',
            'lib/expressions.gram:4:20-4:30',
            'lib/expressions.gram:6:9-6:19',
            'lib/expressions.gram:7:1-7:11',
            'lib/expressions.gram:8:16-8:26',
            'main.gram:13:9-13:19',
        ]);
    });

    test('finds the same references from a use as from the definition', async () => {
        const atoms = await open('lib/atoms.gram');
        const expressions = await open('lib/expressions.gram');
        assert.deepEqual(
            await references(atoms, at(atoms, 'a=expression', 'expression')),
            await references(expressions, at(expressions, 'expression[', 'expression'))
        );
    });

    test('follows includes across several files', async () => {
        const atoms = await open('lib/atoms.gram');
        assert.deepEqual(await references(atoms, at(atoms, 'atom[', 'atom')), [
            'lib/atoms.gram:1:1-1:5',
            'lib/expressions.gram:8:7-8:11',
            'lib/expressions.gram:9:7-9:11',
            'main.gram:15:7-15:11',
            'main.gram:21:11-21:15',
            'main.gram:21:28-21:32',
        ]);
    });

    test('does not mix up grammars that are not connected by includes', async () => {
        const main = await open('main.gram');
        const other = await open('other.gram');
        assert.deepEqual(await references(main, at(main, 'start[', 'start')), ['main.gram:8:1-8:6']);
        assert.deepEqual(await references(other, at(other, 'statement:', 'statement')), [
            'other.gram:5:8-5:17',
            'other.gram:6:1-6:10',
        ]);
    });
});

suite('Document Symbols', () => {
    test('finds all document symbols in file', async () => {
        const main = await open('main.gram');
        assert.deepEqual(await documentSymbols(main), [
            {
                name: 'start',
                kind: vscode.SymbolKind.Class,
                range: '8:1-8:69',
                selectionRange: '8:1-8:6',
            },
            {
                name: 'statements',
                kind: vscode.SymbolKind.Class,
                range: '9:1-9:47',
                selectionRange: '9:1-9:11',
            },
            {
                name: 'statement',
                kind: vscode.SymbolKind.Class,
                range: '10:1-15:15',
                selectionRange: '10:1-10:10',
            },
            {
                name: 'items_pattern',
                kind: vscode.SymbolKind.Class,
                range: '17:1-18:29',
                selectionRange: '17:1-17:14',
            },
            {
                name: 'key_value_pattern',
                kind: vscode.SymbolKind.Class,
                range: '20:1-22:53',
                selectionRange: '20:1-20:18',
            },
        ]);
    });

    test('finds all document symbols in empty file', async () => {
        const main = await open('empty.gram');
        assert.deepEqual(await documentSymbols(main), undefined);
    });
});

suite('@include links', () => {
    test('links the path of an included file', async () => {
        const main = await open('main.gram');
        const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>(
            'vscode.executeLinkProvider',
            main.uri
        );
        assert.equal(links.length, 1);
        assert.equal(main.getText(links[0]!.range), 'lib/expressions.gram');
        assert.equal(links[0]!.target?.fsPath, vscode.Uri.joinPath(fixtures, 'lib/expressions.gram').fsPath);
    });

    test('does not link a file that does not exist', async () => {
        const other = await open('other.gram');
        const links = await vscode.commands.executeCommand<vscode.DocumentLink[]>(
            'vscode.executeLinkProvider',
            other.uri
        );
        assert.deepEqual(links, []);
    });
});

suite('Keeping up with changes', () => {
    suiteTeardown(async () => {
        await vscode.workspace.fs.delete(tmp, { recursive: true, useTrash: false }).then(undefined, () => {});
    });

    test('uses unsaved changes', async () => {
        const document = await vscode.workspace.openTextDocument({
            language: 'pegen',
            content: 'start: rule_a\nrule_a: NAME\n',
        });
        const name = vscode.workspace.asRelativePath(document.uri, false);
        assert.deepEqual(await definitions(document, new vscode.Position(0, 7)), [`${name}:2:1-2:7`]);

        const edit = new vscode.WorkspaceEdit();
        edit.insert(document.uri, new vscode.Position(1, 0), '\n\n');
        assert.ok(await vscode.workspace.applyEdit(edit));
        await eventually(async () => {
            assert.deepEqual(await definitions(document, new vscode.Position(0, 7)), [`${name}:4:1-4:7`]);
        });
    });

    test('picks up files created, changed and deleted on disk', async () => {
        const included = vscode.Uri.joinPath(tmp, 'included.gram');
        const write = (text: string) => vscode.workspace.fs.writeFile(included, new TextEncoder().encode(text));

        const main = vscode.Uri.joinPath(tmp, 'main.gram');
        await vscode.workspace.fs.writeFile(main, new TextEncoder().encode('@include "included.gram"\n\nstart: thing\n'));
        const document = await vscode.workspace.openTextDocument(main);
        const thing = at(document, 'start:', 'thing');
        assert.deepEqual(await definitions(document, thing), []);

        await write('thing: NAME\n');
        await eventually(async () => {
            assert.deepEqual(await definitions(document, thing), ['tmp/included.gram:1:1-1:6']);
        });

        await write('# moved down\nthing: NAME\n');
        await eventually(async () => {
            assert.deepEqual(await definitions(document, thing), ['tmp/included.gram:2:1-2:6']);
        });

        await vscode.workspace.fs.delete(included);
        await eventually(async () => {
            assert.deepEqual(await definitions(document, thing), []);
        });
    });
});
