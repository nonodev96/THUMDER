import { Injectable } from "@angular/core";
import { DEFAULT_BREAKPOINTS, DEFAULT_INTERFACE_FILE_ITEM, DEFAULT_LANG } from "@app/CONSTANTS";
import { type Observable, Subject } from "rxjs";

@Injectable({
  providedIn: "root",
})
export class StorageService {
  private storageSub = new Subject<string>();

  constructor() {
    this.defaultDataInStorage();
  }

  public watchStorage(): Observable<string> {
    return this.storageSub.asObservable();
  }

  /** What is saved, or null. The other webs of the same domain share the storage: what is not JSON is not of THUMDER */
  public getItem(key: string): any {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  }

  public setItem(key: string, data: any): void {
    localStorage.setItem(key, JSON.stringify(data));
    this.storageSub.next(key);
  }

  public hasItem(key: string): boolean {
    return localStorage.getItem(key) !== null;
  }

  public defaultDataInStorage(): void {
    // Spanish used to be saved as "sp", which is not a language code
    if (this.getItem("lang") === "sp") {
      this.setItem("lang", "es");
    }
    if (typeof this.getItem("lang") !== "string") {
      this.setItem("lang", DEFAULT_LANG);
    }
    if (!this.hasItem("interfaceFileItem")) {
      this.setItem("interfaceFileItem", DEFAULT_INTERFACE_FILE_ITEM);
    }
    if (!this.hasItem("breakpoints")) {
      this.setItem("breakpoints", DEFAULT_BREAKPOINTS);
    }
    // The configuration (thumder_configuration) is in ConfigService (core/config)
  }
}
