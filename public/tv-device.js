"use strict";

const codeElement = document.getElementById("code");
const messageElement = document.getElementById("message");
let pending = null;
let checking = false;

async function checkDevice() {
  if (checking) return;
  checking = true;
  try {
    const response = await fetch("/api/tv-device/status", { cache: "no-store" });
    if (!response.ok) throw new Error("无法连接服务器");
    const result = await response.json();
    if (result.status === "active") {
      location.replace("/tv-large.html?source=all&device=1");
      return;
    }
    if (result.status === "tenant_suspended" || result.status === "license_expired") {
      codeElement.textContent = "";
      messageElement.textContent = "公司已暂停或授权到期，请联系平台管理员。恢复后将自动进入看板。";
      return;
    }
    if (result.status === "unbound") pending = null;
    if (!pending || Date.parse(pending.expiresAt) <= Date.now()) {
      const registration = await fetch("/api/tv-device/register", { method: "POST", cache: "no-store" });
      const body = await registration.json();
      if (!registration.ok) throw new Error(body.error || "无法获取绑定码");
      pending = body;
    }
    codeElement.textContent = pending.code;
    messageElement.textContent = "请联系平台管理员，在对应公司电视设备管理中输入绑定码。绑定码 10 分钟有效。";
  } catch (error) {
    codeElement.textContent = "";
    messageElement.textContent = `连接失败：${error.message}，正在重试。`;
  } finally {
    checking = false;
  }
}

checkDevice();
setInterval(checkDevice, 5000);
