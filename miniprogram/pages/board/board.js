const api = require("../../utils/api");
const processStyle = require("../../utils/process-style");
const tvToken = require("../../utils/tv-token");

function tagClass(status) {
  if (["已完成", "已发货", "已开票"].includes(status)) return "tag-ok";
  if (status === "异常" || status === "返工") return "tag-danger";
  if (status === "生产中" || status === "进行中") return "tag-warn";
  return "";
}

Page({
  data: {
    summary: { active: 0, finished: 0, overdue: 0, exceptions: 0 },
    workOrders: [],
    customerWorkOrders: [],
    upstreamCustomer: false,
    customerCompanyTitle: "客户公司订单进度",
    canViewTv: false,
    viewBoardCustomer: false,
    completionPeriod: "today",
    completionPeriodIndex: 0,
    completionPeriods: [
      { value: "today", label: "当天" },
      { value: "3d", label: "三天" },
      { value: "7d", label: "一星期" },
      { value: "30d", label: "一个月" }
    ]
  },
  onShow() {
    if (!api.getUser()) {
      wx.redirectTo({ url: "/pages/login/login" });
      return;
    }
    const tabBar = this.getTabBar && this.getTabBar();
    if (tabBar) tabBar.syncUser();
    this.refreshAccountAndLoad();
  },
  async refreshAccountAndLoad() {
    try {
      const user = await api.refreshUser();
      this.setData({
        upstreamCustomer: user.tenantType === "upstream_customer",
        customerCompanyTitle: this.formatCustomerCompanyTitle(user.companyName),
      });
      const tabBar = this.getTabBar && this.getTabBar();
      if (tabBar) {
        tabBar.syncUser();
      }
      await this.load();
      if (user.tenantType !== "upstream_customer") this.prepareTvViewerToken();
    } catch (err) {
      if (err.statusCode === 401) {
        api.logout();
        wx.reLaunch({ url: "/pages/login/login" });
        return;
      }
      wx.showToast({ title: err.message, icon: "none" });
    }
  },
  formatCustomerCompanyTitle(companyName) {
    const name = String(companyName || "客户").trim();
    const companyLabel = /(公司|厂|集团)$/.test(name) ? name : `${name}公司`;
    return `${companyLabel}订单进度`;
  },
  async prepareTvViewerToken() {
    try {
      await tvToken.prepareTvViewerToken(api.request);
    } catch {}
  },
  async load() {
    try {
      const user = api.getUser();
      if (user.tenantType === "upstream_customer") {
        await this.loadCustomerDashboard();
        return;
      }
      const [data, completion, account] = await Promise.all([
        api.request("/api/dashboard?scope=mobile"),
        api.request(`/api/mobile/completions?period=${this.data.completionPeriod}`),
        api.request("/api/me")
      ]);
      const activeWorkOrders = data.workOrders.filter((item) => item.status !== "已完成");
      const workOrders = activeWorkOrders.map((w) => {
        const routes = (w.routes || []).map((route) => {
          const isCurrent = route.processName === w.currentProcess && route.status !== "已完成";
          const isDone = route.status === "已完成";
          return {
            ...route,
            color: processStyle.colorOf(route.processName),
            segmentClass: `${isDone ? "done" : "todo"} ${isCurrent ? "current" : ""}`
          };
        });
        return { ...w, routes, quantityUnit: w.order?.quantityUnit === "套" ? "套" : "件", tagClass: tagClass(w.status) };
      });
      this.setData({
        workOrders,
        canViewTv: Boolean(account.permissions?.viewTv),
        viewBoardCustomer: Boolean(data.maskedCustomer || (account.permissions?.viewBoardCustomer ?? account.user?.viewBoardCustomer ?? data.permissions?.viewBoardCustomer)),
        summary: {
          active: data.active,
          finished: completion.count,
          overdue: data.overdue,
          exceptions: data.openExceptions
        }
      });
    } catch (err) {
      if (err.statusCode === 401) {
        api.logout();
        wx.reLaunch({ url: "/pages/login/login" });
        return;
      }
      wx.showToast({ title: err.message, icon: "none" });
    }
  },
  openTv() {
    wx.navigateTo({ url: "/pages/tv/tv" });
  },
  async loadCustomerDashboard() {
    const data = await api.request(`/api/customer-portal/dashboard?completionPeriod=${this.data.completionPeriod}`);
    const workOrders = (data.workOrders || []).map((workOrder) => {
      const currentProcess = workOrder.currentProcess || workOrder.routes.find((route) => route.status !== "已完成")?.processName || "";
      const routes = workOrder.routes.map((route) => {
        const isCurrent = route.processName === currentProcess && route.status !== "已完成";
        const isDone = route.status === "已完成";
        return {
          ...route,
          color: processStyle.colorOf(route.processName),
          segmentClass: `${isDone ? "done" : "todo"} ${isCurrent ? "current" : ""}`
        };
      });
      return { ...workOrder, routes, quantityUnit: workOrder.order?.quantityUnit === "套" ? "套" : "件", tagClass: tagClass(workOrder.status) };
    });
    this.setData({
      upstreamCustomer: true,
      canViewTv: true,
      customerWorkOrders: workOrders,
      summary: { active: data.active, finished: data.finished, overdue: data.overdue, exceptions: data.openExceptions }
    });
  },
  logout() {
    wx.showModal({
      title: "退出登录",
      content: "确定退出当前账号吗？",
      success: (result) => {
        if (!result.confirm) return;
        api.logout();
        wx.reLaunch({ url: "/pages/login/login" });
      }
    });
  },
  async selectCompletionPeriod(e) {
    const index = Number(e.detail.value);
    const period = this.data.completionPeriods[index]?.value;
    if (!period || period === this.data.completionPeriod) return;
    this.setData({ completionPeriod: period, completionPeriodIndex: index });
    if (api.getUser()?.tenantType === "upstream_customer") {
      await this.load();
      return;
    }
    try {
      const completion = await api.request(`/api/mobile/completions?period=${period}`);
      this.setData({ "summary.finished": completion.count });
    } catch (err) {
      wx.showToast({ title: err.message, icon: "none" });
    }
  },
  openCompletionDetails() {
    wx.navigateTo({ url: `/pages/completion-details/completion-details?period=${this.data.completionPeriod}` });
  }
});
