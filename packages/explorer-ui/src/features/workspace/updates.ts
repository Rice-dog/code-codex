// Feature-owned parameter state and behavior. Composition supplies explicit host ports only.
import { WorkspaceBridge,ExplorerBridgeError } from "../../bridge";
import { type ExplorerViewState } from "../../contracts/bridge";
import { type UpdateCheckPresentation,type UpdateCheckResult } from "../../contracts/explorer-model";
import { asRecord, errorCode } from "../../core/bridge/response-validation";
import { runtimeEvent } from "../../runtime-events";
import { recordCaughtRuntimeError,runtimeErrorDetails } from "../../runtime-operations";
import { VersionFeedback } from "../../version-feedback";
import { normalizeUpdateCheckResult,normalizeUpdateInstallResult,updateCheckError,updateInstallError } from "../updates/responses";
export interface UpdatesControllerPorts {
  readonly versionFeedback: Pick<VersionFeedback,"cancel"|"show">;
  readonly actionNotice: HTMLElement;
  readonly hideActionNotice: () => void;
  readonly state: ExplorerViewState;
  readonly bridge: WorkspaceBridge|undefined;
  readonly renderStatus: () => void;
  readonly showActionNotice: (message: string,tone?: "success"|"error") => void;
  readonly showActionProgress: (message: string) => void;
  readonly connected: boolean;
  readonly closePreviewMarket: (restoreFocus: boolean) => void;
  readonly updateMessage: HTMLElement;
  readonly updatePopover: HTMLElement;
  readonly statusCode: HTMLButtonElement;
  readonly updateInstallButton: HTMLButtonElement;
  readonly updateLaterButton: HTMLButtonElement;
  readonly showReleaseNotes?: () => boolean;
}
const updateHandoffKey = Symbol.for("code-codex:update-popover:v1");
type UpdateEntry = "menu" | "footer";
type UpdateHandoff = { candidate: UpdateCheckResult; message: string; stage: number; showReleaseNotes?: boolean };
type UpdateDocument = { [updateHandoffKey]?: UpdateHandoff };

export function incomingUpdateVersion(version: string, updateDocument: UpdateDocument = window as Window & UpdateDocument): string | undefined {
  const candidate = updateDocument[updateHandoffKey]?.candidate;
  if (candidate?.latestVersion === version && candidate.currentVersion !== version) return candidate.currentVersion;
}

export class UpdatesController {
async checkStartupVersion(): Promise<void> {
    if(this.startupUpdateStarted) return;
    this.startupUpdateStarted=true;
    await this.checkForUpdates(true);
  }

  // State belongs to this feature; the application consumes it explicitly.
  updateCheckPending = false;
  updateCheckPresentation: UpdateCheckPresentation = "idle";
  updateCheckSummary = `Check GitHub for updates (current version v${__CODE_CODEX_VERSION__})`;
  updateCandidate: UpdateCheckResult | undefined;
  updateDialogOpen = false;
  updateInstallPending = false;

  constructor(private readonly host: UpdatesControllerPorts,private readonly event=runtimeEvent,
    private readonly updateDocument: UpdateDocument = window as Window & UpdateDocument) { }
  startupUpdateStarted=false;
  updateCheckOperation=0;
  #checkTask: Promise<void> | undefined;
  #manualCheckRequested: UpdateEntry | undefined;
  #updateFinished = false;
  #installStage = 0;
  #handoff: UpdateHandoff | undefined;
  #updateEntry: UpdateEntry = "menu";

  restoreInstallProgress(version = __CODE_CODEX_VERSION__): void {
    const handoff = this.updateDocument[updateHandoffKey];
    if (!handoff || this.updateInstallPending || handoff.candidate.latestVersion !== version) return;
    this.openUpdateDialog(handoff.candidate);
    this.#handoff = handoff;
    this.#updateFinished = false;
    this.#installStage = handoff.stage;
    this.updateInstallPending = true;
    this.#showInstallProgress(handoff.message);
    this.renderUpdateDialog();
  }

  confirmRunningVersion(visible: boolean, version = __CODE_CODEX_VERSION__): void {
    const handoff = this.#handoff;
    if (!visible || !handoff || handoff.candidate.latestVersion !== version
      || !this.host.bridge?.available
      || !["ready", "empty", "no-project"].includes(this.host.state)) return;
    const showReleaseNotes = handoff.showReleaseNotes !== false && handoff.candidate.currentVersion !== version
      && this.updateDocument[updateHandoffKey] === handoff;
    this.#finishInstall(`Code-Codex v${version} is installed and running.`, true);
    if (showReleaseNotes) {
      this.host.statusCode.focus({ preventScroll: true });
      if (this.host.showReleaseNotes?.()) this.closeUpdateDialog(false);
    }
  }

  cancelUpdateCheck(): void {
    if(this.updateCheckPending) this.startupUpdateStarted=false;
    this.host.versionFeedback.cancel();
    this.updateCheckOperation+=1;
    this.#checkTask=undefined;
    this.#manualCheckRequested=undefined;
    this.updateCheckPending=false;
    this.updateInstallPending=false;
    this.updateCandidate=undefined;
    this.#handoff=undefined;
    this.closeUpdateDialog(false);
    if(this.updateCheckPresentation==="checking") {
      this.updateCheckPresentation="idle";
      this.updateCheckSummary=`Check GitHub for updates (current version v${__CODE_CODEX_VERSION__})`;
      if(!this.host.actionNotice.hidden&&this.host.actionNotice.dataset.tone==="progress") this.host.hideActionNotice();
    }
  }
  async checkForUpdates(automatic=false, entry: UpdateEntry = "menu"): Promise<void> {
    if(this.updateInstallPending) return;
    const versionVisible=this.host.state==="ready"||this.host.state==="empty"||this.host.state==="no-project";
    if(!automatic&&!versionVisible) return;
    if(!automatic)this.#manualCheckRequested=entry;
    if(this.#checkTask)return this.#checkTask;
    const task=this.#runUpdateCheck(automatic);
    this.#checkTask=task;
    try{await task;}finally{
      if(this.#checkTask===task){this.#checkTask=undefined;this.#manualCheckRequested=undefined;}
    }
  }

  async #runUpdateCheck(automatic:boolean): Promise<void> {
    const bridge=this.host.bridge;
    if(!bridge?.available) {
      this.updateCheckPresentation="error";
      this.updateCheckSummary="Could not check GitHub because Code-Codex is disconnected.";
      this.host.renderStatus();
      this.host.showActionNotice(this.updateCheckSummary,"error");
      return;
    }

    this.closeUpdateDialog(false);
    this.updateCandidate=undefined;
    const operation=++this.updateCheckOperation;
    this.updateCheckPending=true;
    this.updateCheckPresentation="checking";
    this.updateCheckSummary="Checking GitHub for the latest release…";
    this.host.renderStatus();
    if(!automatic) this.host.showActionProgress(this.updateCheckSummary);
    this.event("renderer","version check","started",{ automatic });

    try {
      const result=normalizeUpdateCheckResult(await bridge.request<unknown>(automatic? "explorer.update.startup":"explorer.update.check",{}));
      if(operation!==this.updateCheckOperation||!this.host.connected||bridge!==this.host.bridge) return;

      this.updateCheckPresentation=result.status;
      this.event("renderer","version check",result.status,{ automatic,currentVersion: result.currentVersion,latestVersion: result.latestVersion });
      if(result.status==="updateAvailable") {
        this.updateCheckSummary=`Code-Codex v${result.latestVersion} is available. You are using v${result.currentVersion}.`;
        this.updateCandidate=result;
        if(!this.#manualCheckRequested) this.host.versionFeedback.show("update",result.latestVersion);
        else { this.host.hideActionNotice(); this.openUpdateDialog(result,this.#manualCheckRequested); }
      } else if(result.status==="ahead") {
        this.updateCheckSummary=`This build (v${result.currentVersion}) is newer than GitHub’s latest published release (v${result.latestVersion}).`;
        if(this.#manualCheckRequested) this.host.showActionNotice(this.updateCheckSummary);
      } else {
        this.updateCheckSummary=`Code-Codex v${result.currentVersion} is up to date.`;
        if(!this.#manualCheckRequested) this.host.versionFeedback.show("latest");
        else this.host.showActionNotice(this.updateCheckSummary);
      }
    } catch(error) {
      recordCaughtRuntimeError("#checkForUpdates",error);

      if(operation!==this.updateCheckOperation||!this.host.connected||bridge!==this.host.bridge) return;
      this.updateCheckPresentation="error";
      this.updateCheckSummary=updateCheckError(error);
      this.event("renderer","version check","failed",{ automatic,code: errorCode(error),...runtimeErrorDetails(error) });
      if(!this.#manualCheckRequested) this.host.versionFeedback.show("error");
      else this.host.showActionNotice(this.updateCheckSummary,"error");
    } finally {
      if(operation===this.updateCheckOperation) {
        this.updateCheckPending=false;
        this.host.renderStatus();
      }
    }
  }
  openUpdateDialog(result: UpdateCheckResult, entry: UpdateEntry = "menu"): void {
    this.host.closePreviewMarket(false);
    this.updateCandidate=result;
    this.#updateEntry=entry;
    const committed = this.#handoff?.stage === 5 && this.#handoff.candidate.latestVersion === result.latestVersion;
    this.#updateFinished=committed;
    this.updateDialogOpen=true;
    this.host.updateMessage.textContent=committed ? this.#handoff!.message
      : `v${result.latestVersion} is available. You are using v${result.currentVersion}.`;
    this.host.updatePopover.hidden=false;
    this.host.statusCode.setAttribute("aria-expanded","true");
    this.renderUpdateDialog();
    queueMicrotask(() => {
      if(this.updateDialogOpen&&!this.updateInstallPending) {
        (this.#updateFinished ? this.host.updateLaterButton : this.host.updateInstallButton).focus();
      }
    });
  }
  closeUpdateDialog(restoreFocus: boolean): void {
    if(this.updateInstallPending) return;
    if(!this.updateDialogOpen&&this.host.updatePopover.hidden) return;
    this.updateDialogOpen=false;
    this.host.updatePopover.hidden=true;
    this.host.statusCode.setAttribute("aria-expanded","false");
    if(restoreFocus&&this.host.statusCode.isConnected) this.host.statusCode.focus();
  }
  renderUpdateDialog(): void {
    const title = this.host.updatePopover.querySelector("h3");
    if (title) title.textContent = this.#updateFinished
      ? (this.#handoff ? "Installation complete" : "Update complete")
      : this.updateInstallPending ? "Updating Code-Codex…" : "Code-Codex update available";
    this.host.updateLaterButton.disabled=this.updateInstallPending;
    this.host.updateInstallButton.disabled=this.updateInstallPending;
    this.host.updateInstallButton.textContent="Update";
    this.host.updateInstallButton.hidden=this.#updateFinished;
    this.host.updateLaterButton.textContent=this.#updateFinished?"Close":"Later";
    this.host.updatePopover.setAttribute("aria-busy",String(this.updateInstallPending));
  }
  handleInstallProgress(params: unknown): void {
    const value=asRecord(params);
    if(!this.updateInstallPending||!value||value.latestVersion!==this.updateCandidate?.latestVersion) return;
    const {phase}=value;
    const details=asRecord(value.details);
    const percent=typeof details?.percent==="number"&&Number.isFinite(details.percent)
      ? ` ${Math.max(0,Math.min(100,Math.floor(details.percent)))}%` : "";
    const messages: Record<string,string>={
      "checking release":"Checking the update package…",
      "downloading":`Downloading the update${percent}…`,
      "verifying":"Download complete. Verifying the update package…",
      "waiting for installer window":"Package verified. Starting setup and waiting for its window…",
      "installer window shown": "Installing the update…",
      "files installed": "Installation complete. Reloading Code-Codex…",
      "installer window unconfirmed":"Setup started, but its window has not been confirmed. Please wait; do not start another update.",
    };
    if (phase === "activation ready") {
      if (this.#handoff?.showReleaseNotes) {
        if (value.latestVersion === __CODE_CODEX_VERSION__) return;
        // The old renderer can report success, but the target renderer owns the notes.
        this.#handoff = undefined;
      }
      this.#finishInstall(`Code-Codex v${value.latestVersion} is installed and running.`, true);
      return;
    }
    if (phase === "activation unconfirmed") {
      this.#installStage = 5;
      const code = typeof details?.code === "string" && /^CC-INSTALL-ACTIVATE-\d{3}$/.test(details.code) ? details.code : "";
      this.#finishInstall("Installation completed. The running version could not be confirmed. Check Runtime Information." + (code ? " " + code : ""), "committed");
      return;
    }
    if (phase === "installation failed") {
      this.#finishInstall("The update could not be installed. Check Runtime Information.");
      return;
    }
    if(typeof phase==="string"&&Object.hasOwn(messages,phase)) {
      const stage = phase === "files installed" ? 5
        : phase === "installer window shown" ? 4
        : phase === "installer window unconfirmed" || phase === "waiting for installer window" ? 3
        : phase === "verifying" ? 2 : phase === "downloading" ? 1 : 0;
      if (stage < this.#installStage) return;
      this.#installStage = stage;
      this.#showInstallProgress(messages[phase]!);
      this.event("renderer","update progress","observed",{phase,latestVersion:value.latestVersion,percent:details?.percent});
    }
  }
  #showInstallProgress(message: string): void {
    this.host.updateMessage.textContent=message;
    if (this.#handoff) {
      this.#handoff.message = message;
      this.#handoff.stage = this.#installStage;
    }
  }

  #finishInstall(message: string, result: boolean | "committed" = false): void {
    if (result !== "committed") {
      if (this.updateDocument[updateHandoffKey] === this.#handoff) delete this.updateDocument[updateHandoffKey];
      this.#handoff = undefined;
    }
    this.updateInstallPending = false;
    this.#updateFinished = result !== false;
    this.updateCheckSummary = message;
    this.#showInstallProgress(message);
    this.renderUpdateDialog();
    this.host.renderStatus();
    this.event("renderer", "update progress", result === true ? "ready" : "unconfirmed", {
      latestVersion: this.updateCandidate?.latestVersion,
    });
  }

  async installUpdate(): Promise<void> {
    const candidate=this.updateCandidate;
    const bridge=this.host.bridge;
    if(!candidate||!bridge?.available||this.updateInstallPending||this.#updateFinished) return;

    const operation=this.updateCheckOperation;
    this.updateInstallPending=true;
    this.#installStage = 0;
    this.#updateFinished = false;
    this.#handoff = {
      candidate, message: "", stage: 0,
      showReleaseNotes: this.#updateEntry === "footer" && candidate.status === "updateAvailable"
        && candidate.currentVersion !== candidate.latestVersion,
    };
    this.updateDocument[updateHandoffKey] = this.#handoff;
    this.host.hideActionNotice();
    this.renderUpdateDialog();
    this.host.renderStatus();
    this.#showInstallProgress(`Downloading and verifying Code-Codex v${candidate.latestVersion}…`);
    try {
      const result=normalizeUpdateInstallResult(await bridge.request<unknown>("explorer.update.install",{
        latestVersion: candidate.latestVersion,
      },210_000));
      if(operation!==this.updateCheckOperation||!this.host.connected||bridge!==this.host.bridge) return;
      if(result.latestVersion!==candidate.latestVersion||!result.launched) {
        throw new ExplorerBridgeError({ code: "INVALID_REQUEST",message: "The update installer response was not valid." });
      }
      if (!this.updateInstallPending) return;
      const phase = result.windowReady ? "installer window shown" : "installer window unconfirmed";
      this.handleInstallProgress({ latestVersion: result.latestVersion, phase });
      if (!result.tracking) {
        this.updateInstallPending = false;
        this.renderUpdateDialog();
        this.host.renderStatus();
      }
    } catch(error) {
      recordCaughtRuntimeError("#installUpdate",error);

      if(operation!==this.updateCheckOperation||!this.host.connected||bridge!==this.host.bridge) return;
      if (this.#installStage < 5) this.#finishInstall(updateInstallError(error));
    }
  }
}
