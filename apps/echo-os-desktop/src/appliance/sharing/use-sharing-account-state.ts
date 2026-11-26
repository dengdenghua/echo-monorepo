import { useState } from "react";
import { requestHighRiskApproval } from "@/appliance/approval";
import {
  applyEchoAccountLink,
  applyEchoAccountPassword,
  applyEchoAccountStatus,
  applyEchoAccountUnlink,
  planEchoAccountLink,
  planEchoAccountPassword,
  planEchoAccountStatus,
  planEchoAccountUnlink,
  type EchoAccountLinkDesired,
  type EchoAccountLinkPlan,
  type EchoAccountLifecyclePlan,
  type EchoAccountPasswordDesired,
  type EchoAccountStatusDesired,
  type EchoAccountUnlinkDesired,
} from "@/appliance/accounts";
import {
  applyOmvGroup,
  applyOmvUser,
  applyOmvUserPassword,
  planOmvGroup,
  planOmvUser,
  planOmvUserPassword,
  type OmvGroupDesiredState,
  type OmvGroupPlan,
  type OmvSharingOverview,
  type OmvUserDesiredState,
  type OmvUserPlan,
  type OmvUserPasswordDesiredState,
  type OmvUserPasswordPlan,
} from "@/appliance/omv";
import {
  validFamilyAccountName,
} from "@/appliance/sharing/sharing-helpers";

export function useSharingAccountState({
  overview,
  setError,
  setReloadKey,
}: {
  overview: OmvSharingOverview | null;
  setError: (msg: string | null) => void;
  setReloadKey: (updater: (value: number) => number) => void;
}) {
  const [accountMode, setAccountMode] = useState<
    "group" | "user" | "password" | "echo" | "echoPassword" | null
  >(null);
  const [groupName, setGroupName] = useState("");
  const [groupComment, setGroupComment] = useState("");
  const [groupDesired, setGroupDesired] = useState<OmvGroupDesiredState | null>(
    null,
  );
  const [groupPlan, setGroupPlan] = useState<OmvGroupPlan | null>(null);
  const [groupPlanning, setGroupPlanning] = useState(false);
  const [groupApprovalOpen, setGroupApprovalOpen] = useState(false);
  const [userName, setUserName] = useState("");
  const [userDisplayName, setUserDisplayName] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userPasswordConfirm, setUserPasswordConfirm] = useState("");
  const [userGroups, setUserGroups] = useState<string[]>([]);
  const [userDesired, setUserDesired] = useState<OmvUserDesiredState | null>(
    null,
  );
  const [userPlan, setUserPlan] = useState<OmvUserPlan | null>(null);
  const [userPlanning, setUserPlanning] = useState(false);
  const [userApprovalOpen, setUserApprovalOpen] = useState(false);
  const [passwordUserName, setPasswordUserName] = useState("");
  const [replacementPassword, setReplacementPassword] = useState("");
  const [replacementPasswordConfirm, setReplacementPasswordConfirm] =
    useState("");
  const [passwordDesired, setPasswordDesired] =
    useState<OmvUserPasswordDesiredState | null>(null);
  const [passwordPlan, setPasswordPlan] = useState<OmvUserPasswordPlan | null>(
    null,
  );
  const [passwordPlanning, setPasswordPlanning] = useState(false);
  const [passwordApprovalOpen, setPasswordApprovalOpen] = useState(false);
  const [echoMemberName, setEchoMemberName] = useState("");
  const [echoDisplayName, setEchoDisplayName] = useState("");
  const [echoPassword, setEchoPassword] = useState("");
  const [echoPasswordConfirm, setEchoPasswordConfirm] = useState("");
  const [echoLinkPlan, setEchoLinkPlan] = useState<EchoAccountLinkPlan | null>(
    null,
  );
  const [echoLinkPlanning, setEchoLinkPlanning] = useState(false);
  const [echoLinkApprovalOpen, setEchoLinkApprovalOpen] = useState(false);
  const [echoLifecycleMember, setEchoLifecycleMember] = useState("");
  const [echoLifecyclePlan, setEchoLifecyclePlan] =
    useState<EchoAccountLifecyclePlan | null>(null);
  const [echoStatusDesired, setEchoStatusDesired] =
    useState<EchoAccountStatusDesired | null>(null);
  const [echoStatusApprovalOpen, setEchoStatusApprovalOpen] = useState(false);
  const [echoUnlinkDesired, setEchoUnlinkDesired] =
    useState<EchoAccountUnlinkDesired | null>(null);
  const [echoUnlinkApprovalOpen, setEchoUnlinkApprovalOpen] = useState(false);
  const [echoReplacementPassword, setEchoReplacementPassword] = useState("");
  const [echoReplacementConfirm, setEchoReplacementConfirm] = useState("");
  const [echoPasswordDesired, setEchoPasswordDesired] =
    useState<EchoAccountPasswordDesired | null>(null);
  const [echoPasswordApprovalOpen, setEchoPasswordApprovalOpen] =
    useState(false);
  const [echoLifecyclePlanning, setEchoLifecyclePlanning] = useState(false);

  const clearGroupPreview = () => {
    setGroupDesired(null);
    setGroupPlan(null);
  };

  const previewGroup = async () => {
    const name = groupName.trim();
    if (!validFamilyAccountName(name)) {
      setError(
        "用户组名称必须以小写字母开头，只能使用小写字母、数字、短横线或下划线，且不能使用系统保留名称",
      );
      clearGroupPreview();
      return;
    }
    const nextDesired: OmvGroupDesiredState = {
      schema: "echo.omv.group-desired.v1",
      name,
      comment: groupComment.trim(),
    };
    setGroupPlanning(true);
    setGroupDesired(nextDesired);
    setError(null);
    try {
      setGroupPlan(await planOmvGroup(nextDesired));
    } catch (reason) {
      setGroupPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成用户组创建预览",
      );
    } finally {
      setGroupPlanning(false);
    }
  };

  const confirmGroup = async (password: string) => {
    if (!groupDesired || !groupPlan) return;
    const approval = await requestHighRiskApproval(
      "omv.group.create",
      groupPlan.planId,
      password,
    );
    await applyOmvGroup(groupDesired, groupPlan.planId, approval.approvalToken);
    setGroupApprovalOpen(false);
    setAccountMode(null);
    setGroupName("");
    setGroupComment("");
    clearGroupPreview();
    setReloadKey((value) => value + 1);
  };

  const clearUserPreviewSecret = () => {
    setUserPassword("");
    setUserPasswordConfirm("");
    setUserDesired(null);
    setUserPlan(null);
  };

  const closeUserEditor = () => {
    setUserApprovalOpen(false);
    setAccountMode(null);
    setUserName("");
    setUserDisplayName("");
    setUserGroups([]);
    clearUserPreviewSecret();
  };

  const previewUser = async () => {
    const name = userName.trim();
    const displayName = userDisplayName.trim();
    const categoryCount = [
      /[a-z]/.test(userPassword),
      /[A-Z]/.test(userPassword),
      /[0-9]/.test(userPassword),
      /[^A-Za-z0-9]/.test(userPassword),
    ].filter(Boolean).length;
    if (!validFamilyAccountName(name)) {
      setError(
        "成员账号必须以小写字母开头，只能使用小写字母、数字、短横线或下划线，且不能使用系统保留名称",
      );
      setUserPlan(null);
      return;
    }
    if (!displayName) {
      setError("请填写家庭成员显示名称");
      setUserPlan(null);
      return;
    }
    if (
      userPassword.length < 12 ||
      userPassword.length > 128 ||
      userPassword.toLocaleLowerCase() === name.toLocaleLowerCase() ||
      /[\u0000-\u001f]/.test(userPassword) ||
      (userPassword.length < 20 && categoryCount < 3)
    ) {
      setError(
        "成员密码需为 12–128 位并包含至少三类字符，或使用不少于 20 位的长口令，且不能与账号相同",
      );
      setUserPlan(null);
      return;
    }
    if (userPassword !== userPasswordConfirm) {
      setError("两次输入的成员密码不一致");
      setUserPlan(null);
      return;
    }
    const nextDesired: OmvUserDesiredState = {
      schema: "echo.omv.user-desired.v1",
      name,
      displayName,
      password: userPassword,
      groups: [...userGroups].sort(),
    };
    setUserPlanning(true);
    setUserDesired(nextDesired);
    setError(null);
    try {
      const nextPlan = await planOmvUser(nextDesired);
      setUserPlan(nextPlan);
    } catch (reason) {
      setUserPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成家庭成员创建预览",
      );
    } finally {
      setUserPlanning(false);
    }
  };

  const confirmUser = async (password: string) => {
    if (!userDesired || !userPlan) return;
    try {
      const approval = await requestHighRiskApproval(
        "omv.user.create",
        userPlan.planId,
        password,
      );
      await applyOmvUser(userDesired, userPlan.planId, approval.approvalToken);
    } catch (reason) {
      setUserApprovalOpen(false);
      clearUserPreviewSecret();
      setError(
        "家庭成员创建未完成；成员密码已从界面清除，请重新输入并预览后再试",
      );
      throw reason;
    }
    closeUserEditor();
    setReloadKey((value) => value + 1);
  };

  const clearPasswordResetSecret = () => {
    setReplacementPassword("");
    setReplacementPasswordConfirm("");
    setPasswordDesired(null);
    setPasswordPlan(null);
  };

  const closePasswordReset = () => {
    setPasswordApprovalOpen(false);
    setAccountMode(null);
    setPasswordUserName("");
    clearPasswordResetSecret();
  };

  const beginPasswordReset = (name: string) => {
    clearGroupPreview();
    clearUserPreviewSecret();
    clearPasswordResetSecret();
    clearEchoLinkSecret();
    setPasswordUserName(name);
    setAccountMode("password");
  };

  const previewPasswordReset = async () => {
    const categoryCount = [
      /[a-z]/.test(replacementPassword),
      /[A-Z]/.test(replacementPassword),
      /[0-9]/.test(replacementPassword),
      /[^A-Za-z0-9]/.test(replacementPassword),
    ].filter(Boolean).length;
    if (
      !validFamilyAccountName(passwordUserName) ||
      replacementPassword.length < 12 ||
      replacementPassword.length > 128 ||
      replacementPassword.toLocaleLowerCase() ===
        passwordUserName.toLocaleLowerCase() ||
      /[\u0000-\u001f]/.test(replacementPassword) ||
      (replacementPassword.length < 20 && categoryCount < 3)
    ) {
      setError(
        "新密码需为 12–128 位并包含至少三类字符，或使用不少于 20 位的长口令，且不能与账号相同",
      );
      setPasswordPlan(null);
      return;
    }
    if (replacementPassword !== replacementPasswordConfirm) {
      setError("两次输入的新密码不一致");
      setPasswordPlan(null);
      return;
    }
    const nextDesired: OmvUserPasswordDesiredState = {
      schema: "echo.omv.user-password-desired.v1",
      name: passwordUserName,
      password: replacementPassword,
    };
    setPasswordPlanning(true);
    setPasswordDesired(nextDesired);
    setError(null);
    try {
      setPasswordPlan(await planOmvUserPassword(nextDesired));
    } catch (reason) {
      setPasswordPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法生成成员密码重置预览",
      );
    } finally {
      setPasswordPlanning(false);
    }
  };

  const confirmPasswordReset = async (password: string) => {
    if (!passwordDesired || !passwordPlan) return;
    try {
      const approval = await requestHighRiskApproval(
        "omv.user.password.reset",
        passwordPlan.planId,
        password,
      );
      await applyOmvUserPassword(
        passwordDesired,
        passwordPlan.planId,
        approval.approvalToken,
      );
    } catch (reason) {
      setPasswordApprovalOpen(false);
      clearPasswordResetSecret();
      setError(
        "成员密码重置未确认完成；新密码已从界面清除。凭据状态可能已改变，请重新输入、预览并重试登录验证。",
      );
      throw reason;
    }
    closePasswordReset();
    setReloadKey((value) => value + 1);
  };

  const clearEchoLinkSecret = () => {
    setEchoPassword("");
    setEchoPasswordConfirm("");
    setEchoLinkPlan(null);
  };

  const beginEchoLink = (username: string, displayName: string) => {
    clearGroupPreview();
    clearUserPreviewSecret();
    clearPasswordResetSecret();
    clearEchoLinkSecret();
    setEchoMemberName(username);
    setEchoDisplayName(displayName.trim().slice(0, 64) || username);
    setAccountMode("echo");
  };

  const closeEchoLink = () => {
    setEchoLinkApprovalOpen(false);
    setAccountMode(null);
    setEchoMemberName("");
    setEchoDisplayName("");
    clearEchoLinkSecret();
  };

  const previewEchoLink = async () => {
    const categoryCount = [
      /[a-z]/.test(echoPassword),
      /[A-Z]/.test(echoPassword),
      /[0-9]/.test(echoPassword),
      /[^A-Za-z0-9]/.test(echoPassword),
    ].filter(Boolean).length;
    if (
      echoPassword.length < 12 ||
      echoPassword.length > 72 ||
      echoPassword.toLocaleLowerCase() === echoMemberName.toLocaleLowerCase() ||
      /[\u0000-\u001f]/.test(echoPassword) ||
      (echoPassword.length < 20 && categoryCount < 3)
    ) {
      setError(
        "ECHO 密码需为 12–72 位并包含至少三类字符，或使用不少于 20 位的长口令，且不能与账号相同",
      );
      setEchoLinkPlan(null);
      return;
    }
    if (echoPassword !== echoPasswordConfirm) {
      setError("两次输入的 ECHO 登录密码不一致");
      setEchoLinkPlan(null);
      return;
    }
    const desired: EchoAccountLinkDesired = {
      omvUsername: echoMemberName,
      displayName: echoDisplayName.trim(),
      password: echoPassword,
    };
    setEchoLinkPlanning(true);
    setError(null);
    try {
      setEchoLinkPlan(await planEchoAccountLink(desired));
    } catch (reason) {
      setEchoLinkPlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法预览 ECHO 登录开通",
      );
    } finally {
      setEchoLinkPlanning(false);
    }
  };

  const confirmEchoLink = async (administratorPassword: string) => {
    if (!echoLinkPlan) return;
    const desired: EchoAccountLinkDesired = {
      omvUsername: echoMemberName,
      displayName: echoDisplayName.trim(),
      password: echoPassword,
    };
    try {
      const approval = await requestHighRiskApproval(
        "account.member.link",
        echoLinkPlan.planId,
        administratorPassword,
      );
      await applyEchoAccountLink(
        desired,
        echoLinkPlan.planId,
        approval.approvalToken,
      );
    } catch (reason) {
      setEchoLinkApprovalOpen(false);
      clearEchoLinkSecret();
      setError(reason instanceof Error ? reason.message : "ECHO 登录开通失败");
      throw reason;
    }
    closeEchoLink();
    setReloadKey((value) => value + 1);
  };

  const beginEchoPasswordReset = (username: string) => {
    clearGroupPreview();
    clearUserPreviewSecret();
    clearPasswordResetSecret();
    clearEchoLinkSecret();
    setEchoLifecycleMember(username);
    setEchoReplacementPassword("");
    setEchoReplacementConfirm("");
    setEchoPasswordDesired(null);
    setEchoLifecyclePlan(null);
    setAccountMode("echoPassword");
  };

  const previewEchoPasswordReset = async () => {
    if (echoReplacementPassword !== echoReplacementConfirm) {
      setError("两次输入的 ECHO 登录密码不一致");
      return;
    }
    const desired: EchoAccountPasswordDesired = {
      username: echoLifecycleMember,
      newPassword: echoReplacementPassword,
    };
    setEchoLifecyclePlanning(true);
    setError(null);
    try {
      setEchoPasswordDesired(desired);
      setEchoLifecyclePlan(await planEchoAccountPassword(desired));
    } catch (reason) {
      setEchoPasswordDesired(null);
      setEchoLifecyclePlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法预览 ECHO 密码重置",
      );
    } finally {
      setEchoLifecyclePlanning(false);
    }
  };

  const previewEchoStatus = async (username: string, active: boolean) => {
    const desired = { username, active };
    setEchoLifecyclePlanning(true);
    setError(null);
    try {
      setEchoLifecycleMember(username);
      setEchoStatusDesired(desired);
      setEchoLifecyclePlan(await planEchoAccountStatus(desired));
      setEchoStatusApprovalOpen(true);
    } catch (reason) {
      setEchoStatusDesired(null);
      setEchoLifecyclePlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法预览成员状态变更",
      );
    } finally {
      setEchoLifecyclePlanning(false);
    }
  };

  const confirmEchoStatus = async (administratorPassword: string) => {
    if (!echoStatusDesired || !echoLifecyclePlan) return;
    const approval = await requestHighRiskApproval(
      "account.member.status.set",
      echoLifecyclePlan.planId,
      administratorPassword,
    );
    await applyEchoAccountStatus(
      echoStatusDesired,
      echoLifecyclePlan.planId,
      approval.approvalToken,
    );
    setEchoStatusApprovalOpen(false);
    setEchoStatusDesired(null);
    setEchoLifecyclePlan(null);
    setReloadKey((value) => value + 1);
  };

  const previewEchoUnlink = async (username: string) => {
    const desired = { username };
    setEchoLifecyclePlanning(true);
    setError(null);
    try {
      setEchoLifecycleMember(username);
      setEchoUnlinkDesired(desired);
      setEchoLifecyclePlan(await planEchoAccountUnlink(desired));
      setEchoUnlinkApprovalOpen(true);
    } catch (reason) {
      setEchoUnlinkDesired(null);
      setEchoLifecyclePlan(null);
      setError(
        reason instanceof Error ? reason.message : "无法预览 ECHO 登录移除",
      );
    } finally {
      setEchoLifecyclePlanning(false);
    }
  };

  const confirmEchoUnlink = async (administratorPassword: string) => {
    if (!echoUnlinkDesired || !echoLifecyclePlan) return;
    const approval = await requestHighRiskApproval(
      "account.member.unlink",
      echoLifecyclePlan.planId,
      administratorPassword,
    );
    await applyEchoAccountUnlink(
      echoUnlinkDesired,
      echoLifecyclePlan.planId,
      approval.approvalToken,
    );
    setEchoUnlinkApprovalOpen(false);
    setEchoUnlinkDesired(null);
    setEchoLifecyclePlan(null);
    setReloadKey((value) => value + 1);
  };

  const confirmEchoPasswordReset = async (administratorPassword: string) => {
    if (!echoPasswordDesired || !echoLifecyclePlan) return;
    try {
      const approval = await requestHighRiskApproval(
        "account.member.password.reset",
        echoLifecyclePlan.planId,
        administratorPassword,
      );
      await applyEchoAccountPassword(
        echoPasswordDesired,
        echoLifecyclePlan.planId,
        approval.approvalToken,
      );
    } catch (reason) {
      setEchoPasswordApprovalOpen(false);
      setEchoReplacementPassword("");
      setEchoReplacementConfirm("");
      setError(reason instanceof Error ? reason.message : "ECHO 密码重置失败");
      throw reason;
    }
    setEchoPasswordApprovalOpen(false);
    setEchoReplacementPassword("");
    setEchoReplacementConfirm("");
    setEchoPasswordDesired(null);
    setEchoLifecyclePlan(null);
    setAccountMode(null);
    setReloadKey((value) => value + 1);
  };

  const resetAccountState = () => {
    setGroupPlan(null);
    setGroupDesired(null);
    setUserPlan(null);
    setUserDesired(null);
    setUserPassword("");
    setUserPasswordConfirm("");
    setReplacementPassword("");
    setReplacementPasswordConfirm("");
    setPasswordDesired(null);
    setPasswordPlan(null);
    setEchoLinkPlan(null);
    setEchoPassword("");
    setEchoPasswordConfirm("");
    setEchoLifecyclePlan(null);
    setEchoStatusDesired(null);
    setEchoUnlinkDesired(null);
    setEchoPasswordDesired(null);
    setEchoReplacementPassword("");
    setEchoReplacementConfirm("");
  };

  const selectableUserGroups = (overview?.groups ?? [])
    .map((entry) => entry.name)
    .filter(validFamilyAccountName)
    .sort();

  return {
    accountMode, setAccountMode, groupName, setGroupName, groupComment, setGroupComment, groupPlan, groupPlanning, groupApprovalOpen, setGroupApprovalOpen, userName, setUserName, userDisplayName, setUserDisplayName, userPassword, setUserPassword, userPasswordConfirm, setUserPasswordConfirm, userGroups, setUserGroups, userPlan, userPlanning, userApprovalOpen, setUserApprovalOpen, passwordUserName, passwordPlan, passwordPlanning, replacementPassword, setReplacementPassword, replacementPasswordConfirm, setReplacementPasswordConfirm, passwordApprovalOpen, setPasswordApprovalOpen, echoMemberName, echoDisplayName, setEchoDisplayName, echoPassword, setEchoPassword, echoPasswordConfirm, setEchoPasswordConfirm, echoLinkPlan, echoLinkPlanning, echoLinkApprovalOpen, setEchoLinkApprovalOpen, echoLifecycleMember, echoLifecyclePlan, echoLifecyclePlanning, echoStatusDesired, echoStatusApprovalOpen, setEchoStatusApprovalOpen, echoUnlinkDesired, echoUnlinkApprovalOpen, setEchoUnlinkApprovalOpen, echoReplacementPassword, setEchoReplacementPassword, echoReplacementConfirm, setEchoReplacementConfirm, echoPasswordDesired, echoPasswordApprovalOpen, setEchoPasswordApprovalOpen, clearGroupPreview, previewGroup, confirmGroup, clearUserPreviewSecret, closeUserEditor, previewUser, confirmUser, clearPasswordResetSecret, closePasswordReset, beginPasswordReset, previewPasswordReset, confirmPasswordReset, clearEchoLinkSecret, beginEchoLink, closeEchoLink, previewEchoLink, confirmEchoLink, beginEchoPasswordReset, previewEchoPasswordReset, previewEchoStatus, confirmEchoStatus, previewEchoUnlink, confirmEchoUnlink, confirmEchoPasswordReset, selectableUserGroups, resetAccountState, setPasswordDesired, setPasswordPlan, setUserDesired, setUserPlan, setEchoLinkPlan, setEchoLifecyclePlan, setEchoStatusDesired, setEchoUnlinkDesired, setEchoPasswordDesired,
  };
}

export type SharingAccountState = ReturnType<typeof useSharingAccountState>;
