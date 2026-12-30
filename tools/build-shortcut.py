#!/usr/bin/env python3
"""Builds and signs the "Swipe File" shortcut: the iPhone share sheet, and Services on the Mac.

    npm run shortcut -- https://your-library.netlify.app

Signing uses Apple's `shortcuts` tool, so this needs a Mac. The file never contains your key:
Shortcuts asks for it when you add the shortcut.
"""
import plistlib, subprocess, sys, tempfile, uuid
from pathlib import Path

SITE = (sys.argv[1] if len(sys.argv) > 1 else "https://your-library.netlify.app").rstrip("/")
OUT = Path(__file__).resolve().parent.parent / "public" / "Swipe File.shortcut"
OBJ = "\ufffc"  # stands in for a variable inside text
uid = lambda: str(uuid.uuid4()).upper()

actions = []
def add(name, output=False, **params):
    if output:
        params["UUID"] = uid()
    actions.append({"WFWorkflowActionIdentifier": f"is.workflow.actions.{name}", "WFWorkflowActionParameters": params})
    return {"Type": "ActionOutput", "OutputUUID": params["UUID"], "OutputName": output} if output else None

INPUT = {"Type": "ExtensionInput"}
var = lambda name: {"Type": "Variable", "VariableName": name}
attach = lambda token: {"Value": token, "WFSerializationType": "WFTextTokenAttachment"}
def text(*parts):
    s, at = "", {}
    for p in parts:
        if isinstance(p, dict):
            at[f"{{{len(s)}, 1}}"] = p
            s += OBJ
        else:
            s += p
    return {"Value": {"string": s, "attachmentsByRange": at}, "WFSerializationType": "WFTextTokenString"}
def set_var(name, token):
    add("setvariable", WFVariableName=name, WFInput=attach(token))

site = add("gettext", "Library address", WFTextActionText=SITE)
key = add("gettext", "Library key", WFTextActionText="")

# When you share a Safari page with words selected, take the words too.
kind = add("getitemtype", "Type", WFInput=attach(INPUT))
group = uid()
add("conditional", GroupingIdentifier=group, WFControlFlowMode=0, WFCondition=99,
    WFInput={"Type": "Variable", "Variable": attach(kind)}, WFConditionalActionString="Safari")
picked = add("properties.safariwebpage", "Page Selection", WFContentItemPropertyName="Page Selection", WFInput=attach(INPUT))
set_var("Selection", picked)
name = add("properties.safariwebpage", "Name", WFContentItemPropertyName="Name", WFInput=attach(INPUT))
set_var("Title", name)
add("conditional", GroupingIdentifier=group, WFControlFlowMode=2)

links = add("detect.link", "URLs", WFInput=attach(INPUT))
link = add("getitemfromlist", "Link", WFInput=attach(links), WFItemSpecifier="First Item")

menu, choices = uid(), ["Steal it", "Steal it with a note", "Read later"]
add("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=0, WFMenuPrompt="Swipe File", WFMenuItems=choices)
add("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=1, WFMenuItemTitle=choices[0])
add("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=1, WFMenuItemTitle=choices[1])
note = add("ask", "Note", WFAskActionPrompt="How will you use it?", WFInputType="Text", WFAllowsMultilineText=True)
set_var("Note", note)
add("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=1, WFMenuItemTitle=choices[2])
set_var("Later", add("gettext", "Yes", WFTextActionText="true"))
add("choosefrommenu", GroupingIdentifier=menu, WFControlFlowMode=2)

fields = {"from": ["iPhone"], "shared": [INPUT], "url": [link], "selection": [var("Selection")],
          "title": [var("Title")], "note": [var("Note")], "later": [var("Later")]}
reply = add("downloadurl", "Reply", WFURL=text(site, "/api/capture"), WFHTTPMethod="POST", ShowHeaders=True, WFHTTPBodyType="JSON",
    WFHTTPHeaders={"Value": {"WFDictionaryFieldValueItems": [
        {"WFItemType": 0, "WFKey": text("Authorization"), "WFValue": text("Bearer ", key)}]}, "WFSerializationType": "WFDictionaryFieldValue"},
    WFJSONValues={"Value": {"WFDictionaryFieldValueItems": [
        {"WFItemType": 0, "WFKey": text(k), "WFValue": text(*v)} for k, v in fields.items()]}, "WFSerializationType": "WFDictionaryFieldValue"})
message = add("getvalueforkey", "Message", WFDictionaryKey="message", WFInput=attach(reply))
add("notification", WFNotificationActionTitle="Swipe File", WFNotificationActionBody=text(message), WFNotificationActionSound=False)

shortcut = {
    "WFWorkflowClientVersion": "2700.0.4", "WFWorkflowMinimumClientVersion": 900, "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4274264319, "WFWorkflowIconGlyphNumber": 59771},
    "WFWorkflowTypes": ["ActionExtension", "QuickActions"], "WFQuickActionSurfaces": ["Services"],
    "WFWorkflowInputContentItemClasses": ["WFSafariWebPageContentItem", "WFURLContentItem", "WFArticleContentItem", "WFRichTextContentItem", "WFStringContentItem"],
    "WFWorkflowOutputContentItemClasses": [], "WFWorkflowHasShortcutInputVariables": True,
    # Run with nothing shared (Home Screen, Action button), it steals the clipboard.
    "WFWorkflowNoInputBehavior": {"Name": "WFWorkflowNoInputBehaviorGetClipboard", "Parameters": {}},
    "WFWorkflowImportQuestions": [
        {"ActionIndex": 0, "Category": "Parameter", "ParameterKey": "WFTextActionText", "Text": "Your library's address", "DefaultValue": SITE},
        {"ActionIndex": 1, "Category": "Parameter", "ParameterKey": "WFTextActionText", "Text": "Your library key", "DefaultValue": ""}],
    "WFWorkflowActions": actions,
}
with tempfile.TemporaryDirectory() as tmp:
    raw = Path(tmp) / "Swipe File.shortcut"
    raw.write_bytes(plistlib.dumps(shortcut, fmt=plistlib.FMT_BINARY))
    done = subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", str(raw), "--output", str(OUT)], capture_output=True, text=True)
if not OUT.exists() or done.returncode:
    sys.exit(f"Signing failed: {done.stderr.strip()}")
print(f"Signed {OUT.name} for {SITE}")
