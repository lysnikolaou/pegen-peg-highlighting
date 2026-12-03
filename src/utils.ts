import * as vscode from 'vscode';

export function rangeToString(range: vscode.Range, offset: number = 1): string {
    const start = range.start;
    const end = range.end;
    return `${start.line + offset}:${start.character + offset}-${end.line + offset}:${end.character + offset}`;
}

export function locationToString(location: vscode.Location): string {
    return `${vscode.workspace.asRelativePath(location.uri, false)}:${rangeToString(location.range)}`;
}
