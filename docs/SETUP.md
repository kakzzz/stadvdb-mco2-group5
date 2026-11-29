# Cloud Setup Guide

The 3 machines are **already set up** (MySQL installed, shared user created, all nodes can reach each other). You do **not** need to install anything on them. This guide shows how to get in.

All passwords are in the group chat, not here.

## Which tool do I need?

| I want to... | Use |
|---|---|
| Look at or edit the data | MySQL Workbench |
| Run commands on a machine (deploy, check logs) | SSH from Command Prompt |
| Turn machines on/off, or SSH isn't working | Proxmox website |

## 1. MySQL Workbench (most people only need this)

Make 3 connections:

| Name | Hostname | Port | Username |
|---|---|---|---|
| Node 1 (Central) | 103.231.240.136 | 61027 | mco2 |
| Node 2 | 103.231.240.136 | 61028 | mco2 |
| Node 3 | 103.231.240.136 | 61029 | mco2 |

Password: the shared MySQL password from the group chat.

## 2. SSH (run commands on a machine)

Open **Command Prompt** (not PowerShell ISE) and run one of these:

```
ssh root@103.231.240.136 -p 20028     (Node 1)
ssh root@103.231.240.136 -p 20029     (Node 2)
ssh root@103.231.240.136 -p 20030     (Node 3)
```

- First time: type `yes` when asked.
- Password: the **root password** for that server (each server may have its own).
- Nothing shows while you type a password. That's normal.
- In Command Prompt, **right-click = paste**. Right-click only once.

**How to tell where you are:**
- `C:\Users\...>` means you're on your own laptop.
- `root@stadvdb-s40b-09-server0:~#` means you're inside a node.

Type `exit` to leave a node.

## 3. Proxmox (control panel)

1. Go to https://ccscloud2.dlsu.edu.ph
2. If Chrome says "not private": click **Advanced**, then **Proceed**. This is expected.
3. Log in as `STADVDB-S40B-09`, realm **Proxmox VE authentication server**.
4. Click **OK** on the "No valid subscription" popup (it's harmless).

| Container | Node |
|---|---|
| 62009 (server0, on hera) | Node 1 |
| 67009 (server1, on artemis) | Node 2 |
| 67509 (server2, on athena) | Node 3 |

To turn one on: click it, then **Start**. To type commands without SSH: click it, then **Console**.

**Pasting into the Proxmox Console adds junk characters.** Type this first (by hand), then pasting works:
```
bind 'set enable-bracketed-paste off'
```

## Internal vs public addresses

- **Public** `103.231.240.136` + port: use from your laptop.
- **Internal** `10.20.200.28 / .29 / .30`: used by the nodes (and our app) to talk to each other. These do **not** work from your laptop.

## Do not

- Click **Snapshot > Rollback** (wipes the machine).
- Run `do-release-upgrade` (can break things).
- Change the MySQL password without telling everyone.

## What was done during setup (for the report)

1. Started 3 Ubuntu 24.04 LXC containers on CCS Cloud.
2. Enabled root password login over SSH.
3. Installed MySQL 8.0 on each node.
4. Set `bind-address = 0.0.0.0` so MySQL accepts remote connections.
5. Created a shared MySQL user `mco2` on all 3 nodes.
6. Tested: laptop to each node (Workbench), and every node to every other node (6 directions, using internal IPs).
