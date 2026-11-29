# AI Usage Log

Required for the report (Section 9.1) and the `STADVDB-MCO2-Group5-AI` file. **Add an entry whenever AI helped with something important.** Don't wait until the end; it's hard to remember later.

The report needs: when and how AI was used, the important prompts, and **how we checked that the AI was right**.

## Template (copy this for each entry)

```
### [Date] [Your name]: [Short title]
- Tool: (e.g., Claude, ChatGPT, Copilot)
- Task area: DDB setup / app design / simulation and experiments / report writing / slides
- Prompt (main one): "..."
- What AI gave us: (1 to 2 lines)
- How we checked it: (e.g., ran the command and tested in Workbench; compared with lecture notes)
- What we changed: (if anything)
```

## Entries

### Nov 29 to 30, Lanz: Project breakdown and CCS Cloud setup
- Tool: Claude
- Task area: DDB setup and configuration
- Prompt (main one): Asked for a simple summary of the MCO2 specs, a check of our lecture knowledge, help reading the CCS Cloud spreadsheet, and step-by-step setup of the 3 nodes.
- What AI gave us: A project summary, a suggested table (`trans`) and fragmentation rule (by year), commands to enable SSH, install MySQL, allow remote connections, and create a shared user, and a task split for two pairs.
- How we checked it: Ran each command and confirmed it worked: Workbench connected to all 3 nodes, and `SELECT @@hostname` from each node returned the correct other node (6 directions). Checked the table choice against the FAQ (at least 5 columns, at least 20,000 rows).
- What we changed: Fixed SSH login (root password login was blocked by default) and changed the MySQL password to a stronger one.
