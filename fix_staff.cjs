const fs = require('fs');
const path = 'C:\\Users\\IPREP\\Desktop\\GNET-2026\\src\\pages\\School\\StaffManagement.tsx';
let content = fs.readFileSync(path, 'utf8');

// Normalize line endings
content = content.replace(/\r\n/g, '\n');

const oldPattern = `title="View temporary password"
                              className="hover:bg-amber-50 hover:text-amber-600"
                            >
                              <KeyRound className="w-4 h-4" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            onClick={() => handleDeleteStaff(staff.id)}
                            title={t("pages:staff.confirm.deleteTitle")}
                            className="hover:bg-rose-50 hover-text-rose-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </td>
                    }}`;

const newPattern = `title="View temporary password"
                              className="hover:bg-amber-50 hover:text-amber-600"
                            >
                              <KeyRound className="w-4 h-4" />
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            onClick={() => setShowViewDetailsDrawer(true)}
                            title="View details"
                            className="hover:bg-slate-50 hover:text-slate-800"
                          >
                            <Info className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="compact"
                            onClick={() => handleDeleteStaff(staff.id)}
                            title={t("pages:staff.confirm.deleteTitle")}
                            className="hover:bg-rose-50 hover-text-rose-600"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </td>
                    }}`;

if (content.includes(oldPattern)) {
    content = content.replace(oldPattern, newPattern);
    // Put back \r\n
    content = content.replace(/\n/g, '\r\n');
    fs.writeFileSync(path, content);
    console.log("Replacement successful!");
} else {
    console.log("Pattern not found");
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i++) {
        if (lines[i].includes('View temporary password')) {
            console.log(`Line ${i}: ${JSON.stringify(lines[i])}`);
        }
    }
}
