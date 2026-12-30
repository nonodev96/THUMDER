import { DOCUMENT } from "@angular/common";
import { Component, inject, type OnInit } from "@angular/core";
import { RouterOutlet } from "@angular/router";
import { LAYOUT_CLASSES, SidebarService } from "@core/services/layout/sidebar.service";
import { AsideLeftComponent } from "../../components/aside/aside-left/aside-left.component";
import { FooterComponent } from "../../components/footers/footer/footer.component";
import { AuthNavbarComponent } from "../../components/navbars/auth-navbar/auth-navbar.component";
import { PageHeaderComponent } from "../../components/page-header/page-header.component";

@Component({
  selector: "THUMDER-layout-landing",
  templateUrl: "./layout-landing.component.html",
  imports: [AuthNavbarComponent, AsideLeftComponent, PageHeaderComponent, RouterOutlet, FooterComponent],
})
export class LayoutLandingComponent implements OnInit {
  private _document = inject<Document>(DOCUMENT);
  sidebar = inject(SidebarService);

  ngOnInit(): void {
    this._document.body.classList.add(...LAYOUT_CLASSES);
    // The landing pages start with the sidebar folded (before the navbar shows its state)
    this.sidebar.collapse();
  }
}
