export type Role = "admin" | "member";
export type WorkStatus = "未开始" | "制作中" | "审批" | "结束";

export interface User {
  id: number;
  username: string;
  display_name: string;
  role: Role;
  created_at: string;
}

export interface AuthedRequestUser extends User {}

declare global {
  namespace Express {
    interface Request {
      user?: AuthedRequestUser;
    }
  }
}

export interface WorkItemRow {
  id: number;
  name: string;
  description: string;
  creator_id: number;
  owner_id: number;
  approver_id: number;
  start_date: string;
  end_date: string;
  estimated_hours: number;
  status: WorkStatus;
  created_at: string;
  updated_at: string;
}
